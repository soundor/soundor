#include "gpu/webgl/WebGLModule.h"
#include "modules/ui/UiModule.h"
#include "render/ViewRenderer.h"
#include "web/Web.h"

#include <soundor/js/Events.h>
#include <soundor/js/Streams.h>
#include <soundor/runtime/RuntimeHost.h>

#include <string>
#include <utility>

namespace soundor::inline SOUNDOR_ABI_NAMESPACE
{
    namespace
    {
        std::shared_ptr<js::ModuleLoader> loaderFor(RuntimeHost::Options& options)
        {
            if (options.moduleLoader != nullptr)
                return std::move(options.moduleLoader);
            if (options.resources != nullptr)
                return std::make_shared<platform::ResourceModuleLoader>(options.resources);
            return nullptr;
        }
    } // namespace

    RuntimeHost::RuntimeHost(Options options)
        : resources(options.resources),
          renderer(std::make_unique<ui::Renderer>(
              [assets = options.resources](std::string_view id) -> std::optional<std::span<const std::uint8_t>>
              {
                  if (assets == nullptr || id.empty() || id.find('/') != std::string_view::npos)
                      return std::nullopt;
                  return assets->find("assets/" + std::string(id));
              })),
          uiSurface(std::make_shared<ui::Surface>(ui::Surface::Options {
              options.textEngine != nullptr ? std::move(options.textEngine) : renderer->textEngine(),
              renderer->images(),
              std::move(options.clipboard),
          })),
          view(std::make_unique<render::ViewRenderer>(*renderer)),
          semantics(std::make_unique<a11y::SurfaceSemantics>(*uiSurface)),
          jsRuntime(std::make_unique<js::Runtime>(options.runtime)),
          jsContext(std::make_unique<js::Context>(*jsRuntime, js::ContextOptions { loaderFor(options) })),
          hasParameters(options.parameters != nullptr),
          dispatchModules(std::move(options.dispatchModules))
    {
        if (options.animationClock)
            uiSurface->animations().setClock(std::move(options.animationClock));
        uiSurface->animations().setReducedMotion(options.reducedMotion);
        web::install(*jsContext,
                     web::Services {
                         std::move(options.http),
                         std::move(options.dataDirectory),
                         std::move(options.hostInfo),
                         std::move(options.pluginId),
                         std::move(options.pluginName),
                         std::move(options.pluginVersion),
                         std::move(options.environment),
                         std::move(options.urlOpener),
                         std::move(options.fileDialogs),
                         // The surface outlives the context.
                         [surface = uiSurface.get()] { return surface->consumeUserActivation(); },
                     });
        if (options.parameters != nullptr)
            parameters::install(*jsContext, std::move(options.parameters));
        if (renderer->setGpuDevice(options.gpuDevice) && options.runtime.log)
            options.runtime.log(js::LogLevel::Info, "UI renderer: Skia Ganesh / ANGLE");
        ui::install(*jsContext, uiSurface);
        gpu::installWebGL(*jsContext, std::move(options.gpuDevice), options.allowSoftwareGpu);
        if (options.installModules)
            options.installModules(*jsContext);
        if (! options.entry.empty())
        {
            entryOutcome = jsContext->importModule(options.entry);
            if (! entryOutcome)
            {
                const auto& error = entryOutcome.error();
                std::string message = "The plugin UI failed to start: " + error.toString();
                if (! error.stack.empty())
                    message += "\n" + error.stack;
                if (options.runtime.log)
                    options.runtime.log(js::LogLevel::Error, message);
            }
        }
    }

    // The context goes first, then the runtime frees every remaining object.
    RuntimeHost::~RuntimeHost()
    {
        jsContext.reset();
        jsRuntime.reset();
    }

    void RuntimeHost::tick()
    {
        auto last = std::chrono::steady_clock::now();
        // Adds the time since the previous step to `step`.
        const auto lap = [&last](std::uint64_t& step)
        {
            const auto now = std::chrono::steady_clock::now();
            step +=
                static_cast<std::uint64_t>(std::chrono::duration_cast<std::chrono::nanoseconds>(now - last).count());
            last = now;
        };
        ++ticked.ticks;
        uiSurface->animations().tick();
        lap(ticked.nativeAnimations);
        // One time limit over the whole tick, armed once.
        const js::TimeLimitScope limit(*jsContext);
        ui::notifyVisibility(*jsContext);
        ui::notifyFocus(*jsContext);
        web::tick(*jsContext);
        lap(ticked.web);
        if (hasParameters)
        {
            parameters::dispatchChanges(*jsContext);
            lap(ticked.parameters);
        }
        // The backend's own modules (state, history): in the order their
        // changes were made, next to the parameters', under the same limit.
        if (dispatchModules)
        {
            dispatchModules(*jsContext);
            lap(ticked.modules);
        }
        // What native code published (soundor:native events) since the last
        // tick.
        js::deliverEvents(*jsContext);
        lap(ticked.events);
        // The newest value of each soundor:native stream, once a tick.
        js::deliverStreams(*jsContext);
        lap(ticked.streams);
        // What code scrolled since the last tick, before the frame's callbacks.
        uiSurface->deliverScrolls();
        // The size the backend gave the surface (and its editor) since the
        // last tick, before the frame laid out at it.
        ui::notifyViewSize(*jsContext);
        ui::notifyEditorSize(*jsContext);
        jsRuntime->runPendingJobs();
        lap(ticked.jobs);
        ui::notifyAnimations(*jsContext);
        ui::frame(*jsContext);
        lap(ticked.animationFrames);
        // What changed under a pointer that did not move: hover, and the
        // cursor, follow it, as in browsers.
        uiSurface->refreshHover();
        jsRuntime->runPendingJobs();
        lap(ticked.jobs);
        // What WebGL drew this tick shows in its canvases.
        gpu::presentWebGL(*jsContext);
        lap(ticked.presentWebGL);
    }

    RuntimeHost::Statistics RuntimeHost::statistics() const
    {
        return { ticked, jsRuntime->statistics(), uiSurface->statistics() };
    }

    bool RuntimeHost::performAccessibilityAction(const a11y::ActionRequest& request)
    {
        const js::TimeLimitScope limit(*jsContext);
        const bool handled = semantics->perform(request);
        jsRuntime->runPendingJobs();
        return handled;
    }

    void RuntimeHost::answerFileWindow(platform::FileDialogs::Choice answer)
    {
        web::answerFileWindow(*jsContext, std::move(answer));
    }

    double RuntimeHost::seconds() const
    {
        return std::chrono::duration<double>(std::chrono::steady_clock::now() - started).count();
    }

    bool RuntimeHost::blink()
    {
        // A blinking caret changes the picture twice a second.
        const long long phase = uiSurface->animating() ? static_cast<long long>(seconds() / 0.53) : -1;
        if (phase == blinkPhase)
            return false;
        blinkPhase = phase;
        uiSurface->invalidate(uiSurface->focused());
        return true;
    }

    bool RuntimeHost::needsRender()
    {
        const bool blinked = blink();
        bool debugChanged = false;
#if SOUNDOR_DEVTOOLS
        debugChanged = uiSurface->takeDebugChanges();
#endif
        return uiSurface->takeChanges() || blinked || debugChanged;
    }

    const render::Frame& RuntimeHost::frame(const render::Capabilities& compositor)
    {
        blink();
        return view->update(*uiSurface, seconds(), compositor.device);
    }

    void RuntimeHost::render(const render::Bitmap& target)
    {
        // Every GPU canvas, not only those with a new image: a GPU compositor
        // shows them without reading them back, so their pixels can be stale.
        render::ViewRenderer::readBackAllCanvases(*uiSurface);
        renderer->render(*uiSurface, target, seconds());
    }

    std::optional<std::span<const std::uint8_t>> RuntimeHost::asset(std::string_view id) const
    {
        if (resources == nullptr || id.empty() || id.find('/') != std::string_view::npos)
            return std::nullopt;
        return resources->find("assets/" + std::string(id));
    }
} // namespace soundor::inline SOUNDOR_ABI_NAMESPACE
