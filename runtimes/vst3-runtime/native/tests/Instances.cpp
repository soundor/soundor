// Plugins in one process, as a DAW has them: `soundor_vst3_instances
// <bundle>...` loads every bundle given (copies of one plugin at other paths
// are other binaries: other versions of it, as far as the process can
// tell), makes two instances of each, connects each component to its
// controller as a host does, then processes them all with different gains
// and checks each heard only its own, and tears them down in another order
// than they were made. In between, it hands a component the messages a
// controller sends of an audition, and the values an edit or a load that ends
// one sets as late as a host may.
//
// `soundor_vst3_instances --editor <bundle>` opens the plugin's editor in an
// X11 window instead, runs it until the UI's async native method started the
// controller's worker thread, closes and unloads everything, and returns from
// main() as a host does: the exit status tells whether the process survived
// its exit.
//
// The bundles are the VST3 runtime's test plugin (tests/plugin): output =
// input × gain, `gain` a parameter whose VST3 id is 3165055 (its id's hash).
// tests/plugin.test.ts runs this after building it.

#include <X11/Xlib.h>
#include <dlfcn.h>
#include <pluginterfaces/base/ipluginbase.h>
#include <pluginterfaces/gui/iplugview.h>
#include <pluginterfaces/vst/ivstaudioprocessor.h>
#include <pluginterfaces/vst/ivstchannelcontextinfo.h>
#include <pluginterfaces/vst/ivstcomponent.h>
#include <pluginterfaces/vst/ivsteditcontroller.h>
#include <pluginterfaces/vst/ivstmessage.h>
#include <poll.h>
#include <public.sdk/source/common/memorystream.h>
#include <public.sdk/source/vst/hosting/hostclasses.h>
#include <public.sdk/source/vst/hosting/parameterchanges.h>

#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstdio>
#include <filesystem>
#include <fstream>
#include <memory>
#include <optional>
#include <string>
#include <utility>
#include <vector>

using namespace Steinberg;

namespace
{
    constexpr Vst::ParamID gain = 3165055;
    constexpr int frames = 256;
    int failures = 0;

    void check(bool condition, const std::string& what)
    {
        if (! condition)
        {
            std::fprintf(stderr, "FAILED: %s\n", what.c_str());
            ++failures;
        }
    }

    struct Module
    {
        void* handle = nullptr;
        IPluginFactory* factory = nullptr;
    };

    Module load(const std::filesystem::path& bundle)
    {
        const auto name = bundle.stem().string();
        const auto binary = bundle / "Contents" / "x86_64-linux" / (name + ".so");
        Module out;
        out.handle = dlopen(binary.c_str(), RTLD_NOW | RTLD_LOCAL);
        if (out.handle == nullptr)
        {
            // NOLINTNEXTLINE(concurrency-mt-unsafe): the test's one thread loads plugins.
            const char* error = dlerror();
            check(false, "dlopen " + binary.string() + ": " + (error != nullptr ? error : ""));
        }
        if (out.handle == nullptr)
            return out;
        using Entry = bool (*)(void*);
        using GetFactory = IPluginFactory* (*)();
        auto* entry = reinterpret_cast<Entry>(dlsym(out.handle, "ModuleEntry"));
        auto* getFactory = reinterpret_cast<GetFactory>(dlsym(out.handle, "GetPluginFactory"));
        check(entry != nullptr && getFactory != nullptr, "the entry points of " + binary.string());
        // Nothing else of a plugin is visible to the process.
        check(dlsym(out.handle, "soundor_vst3_plugin") == nullptr, "soundor_vst3_plugin is hidden");
        check(dlsym(out.handle, "soundor_processor_create") == nullptr, "soundor_processor_create is hidden");
        if (entry != nullptr && entry(out.handle) && getFactory != nullptr)
            out.factory = getFactory();
        return out;
    }

    struct Instance
    {
        IPtr<Vst::IComponent> component;
        IPtr<Vst::IAudioProcessor> processor;
        IPtr<Vst::IEditController> controller;
        IPtr<Vst::IConnectionPoint> componentPoint, controllerPoint;
        std::string name;
    };

    Instance create(IPluginFactory& factory, FUnknown* host, const std::string& name)
    {
        Instance out;
        out.name = name;
        PClassInfo info {};
        for (int32 i = 0; i < factory.countClasses(); ++i)
            if (factory.getClassInfo(i, &info) == kResultOk && std::string(info.category) == kVstAudioEffectClass)
                break;
        Vst::IComponent* component = nullptr;
        check(factory.createInstance(info.cid, Vst::IComponent::iid, reinterpret_cast<void**>(&component)) == kResultOk,
              name + ": create the component");
        if (component == nullptr)
            return out;
        out.component = owned(component);
        check(component->initialize(host) == kResultOk, name + ": initialize the component");
        out.processor = FUnknownPtr<Vst::IAudioProcessor>(out.component);
        if (const FUnknownPtr<Vst::IProcessContextRequirements> requirements(out.processor); requirements)
        {
            using Context = Vst::IProcessContextRequirements;
            constexpr auto flags = Context::kNeedTransportState | Context::kNeedTempo | Context::kNeedTimeSignature
                                   | Context::kNeedProjectTimeMusic | Context::kNeedBarPositionMusic
                                   | Context::kNeedCycleMusic | Context::kNeedFrameRate;
            check((requirements->getProcessContextRequirements() & flags) == flags,
                  name + ": requests transport fields");
        }
        else
            check(false, name + ": exposes process context requirements");
        TUID controllerId {};
        check(component->getControllerClassId(controllerId) == kResultOk, name + ": its controller's class");
        Vst::IEditController* controller = nullptr;
        check(factory.createInstance(controllerId, Vst::IEditController::iid, reinterpret_cast<void**>(&controller))
                  == kResultOk,
              name + ": create the controller");
        if (controller == nullptr)
            return out;
        out.controller = owned(controller);
        check(controller->initialize(host) == kResultOk, name + ": initialize the controller");
        if (const FUnknownPtr<Vst::ChannelContext::IInfoListener> listener(out.controller); listener)
        {
            const auto attributes = Vst::HostAttributeList::make();
            attributes->setString(Vst::ChannelContext::kChannelNameKey, u"Lead track");
            check(listener->setChannelContextInfos(attributes) == kResultOk, name + ": accepts track metadata");
        }
        else
            check(false, name + ": exposes a channel context listener");
        out.componentPoint = FUnknownPtr<Vst::IConnectionPoint>(out.component);
        out.controllerPoint = FUnknownPtr<Vst::IConnectionPoint>(out.controller);
        if (out.componentPoint && out.controllerPoint)
        {
            out.componentPoint->connect(out.controllerPoint);
            out.controllerPoint->connect(out.componentPoint);
        }
        // The controller learns the component's state, as a host does.
        MemoryStream state;
        check(component->getState(&state) == kResultOk, name + ": the component's state");
        state.seek(0, IBStream::kIBSeekSet, nullptr);
        check(controller->setComponentState(&state) == kResultOk, name + ": the controller reads it");
        Vst::ProcessSetup setup { Vst::kRealtime, Vst::kSample32, frames, 48000 };
        check(out.processor->setupProcessing(setup) == kResultOk, name + ": set up processing");
        check(component->setActive(true) == kResultOk, name + ": activate");
        out.processor->setProcessing(true);
        return out;
    }

    // `normalizedGain`: the host's change in this block, if any.
    float process(Instance& instance, std::optional<double> normalizedGain, int32 mode = Vst::kRealtime)
    {
        std::vector<float> left(frames, 0.5f), right(frames, 0.5f), outLeft(frames), outRight(frames);
        float* inputs[] = { left.data(), right.data() };
        float* outputs[] = { outLeft.data(), outRight.data() };
        Vst::AudioBusBuffers in {};
        in.numChannels = 2;
        in.channelBuffers32 = inputs;
        Vst::AudioBusBuffers out {};
        out.numChannels = 2;
        out.channelBuffers32 = outputs;
        Vst::ParameterChanges changes;
        int32 index = 0;
        if (normalizedGain)
            if (auto* queue = changes.addParameterData(gain, index))
                queue->addPoint(0, *normalizedGain, index);
        Vst::ProcessData data {};
        data.processMode = mode;
        data.symbolicSampleSize = Vst::kSample32;
        data.numSamples = frames;
        data.numInputs = 1;
        data.numOutputs = 1;
        data.inputs = &in;
        data.outputs = &out;
        data.inputParameterChanges = &changes;
        check(instance.processor->process(data) == kResultOk, instance.name + ": process");
        return outRight[frames - 1];
    }

    // What the controller tells the component of an audition (Presets.h's
    // auditionMessage()); the gain is parameter 0, its range 0 to 2.
    void tellAudition(Instance& instance, const std::string& audition)
    {
        const auto message = owned(new Vst::HostMessage());
        message->setMessageID("soundor.audition");
        message->getAttributes()->setBinary("audition", audition.data(), static_cast<uint32>(audition.size()));
        check(instance.componentPoint->notify(message) == kResultOk, instance.name + ": takes " + audition);
    }

    void checkAudition(Instance& instance)
    {
        // The input is 0.5: the output is the normalized gain.
        const auto expect = [&](float heard, double normalized, const std::string& what)
        {
            check(std::fabs(heard - static_cast<float>(normalized)) < 1e-4f,
                  instance.name + ": " + what + " (" + std::to_string(heard) + ")");
        };
        const auto playing = [](double normalized, bool settling)
        {
            return R"({"parameters":[[0,)" + std::to_string(2 * normalized) + R"(]],"state":{},"settling":)"
                   + (settling ? "true}" : "false}");
        };
        process(instance, 0.25);
        tellAudition(instance, playing(0.5, false));
        expect(process(instance, {}), 0.5, "plays the audition");
        expect(process(instance, 0.125), 0.5, "automation goes on underneath");
        expect(process(instance, {}, Vst::kOffline), 0.125, "an offline render has its own");
        expect(process(instance, {}), 0.5, "plays the audition again");
        tellAudition(instance, "null");
        expect(process(instance, {}), 0.125, "stopped, where the automation is");

        // A load: its value is with the host, which is late to bring it.
        tellAudition(instance, playing(0.5, false));
        process(instance, {});
        tellAudition(instance, playing(0.75, true));
        for (int block = 0; block < 5; ++block)
            expect(process(instance, {}), 0.75, "the loaded value before the host has it");
        expect(process(instance, 0.75), 0.75, "the loaded value from the host");
        expect(process(instance, 0.25), 0.25, "the host's next one");
        // Another value first, a newer one: a slider goes on.
        tellAudition(instance, playing(0.5, true));
        expect(process(instance, 0.625), 0.625, "a newer value than the one waited for");
        expect(process(instance, 0.25), 0.25, "and the next");
        // Never: the host's stands after half a second.
        tellAudition(instance, playing(0.5, true));
        expect(process(instance, {}), 0.5, "waits for the value");
        for (int block = 0; block < 48000 / 2 / frames + 1; ++block)
            process(instance, {});
        expect(process(instance, {}), 0.25, "gives up waiting");

        // A restore ends one.
        MemoryStream state;
        check(instance.component->getState(&state) == kResultOk, instance.name + ": its state");
        tellAudition(instance, playing(0.5, false));
        expect(process(instance, {}), 0.5, "plays before a restore");
        state.seek(0, IBStream::kIBSeekSet, nullptr);
        check(instance.component->setState(&state) == kResultOk, instance.name + ": restores it");
        expect(process(instance, {}), 0.25, "its own after a restore");
    }

    void destroy(Instance& instance)
    {
        if (! instance.component)
            return;
        instance.processor->setProcessing(false);
        instance.component->setActive(false);
        if (instance.componentPoint && instance.controllerPoint)
        {
            instance.componentPoint->disconnect(instance.controllerPoint);
            instance.controllerPoint->disconnect(instance.componentPoint);
        }
        if (instance.controller)
            instance.controller->terminate();
        instance.component->terminate();
        instance = {};
    }

    void unload(const Module& module)
    {
        if (module.factory != nullptr)
            module.factory->release();
        if (module.handle != nullptr)
        {
            if (auto* exit = reinterpret_cast<bool (*)()>(dlsym(module.handle, "ModuleExit")))
                exit();
            dlclose(module.handle);
        }
    }

    // The editor's frame, with the run loop a Linux host lends it.
    class Frame final : public IPlugFrame, public Linux::IRunLoop
    {
    public:
        Frame() = default;
        virtual ~Frame() = default;
        Frame(const Frame&) = delete;
        Frame& operator=(const Frame&) = delete;

        tresult PLUGIN_API resizeView(IPlugView* view, ViewRect* size) override { return view->onSize(size); }

        tresult PLUGIN_API registerEventHandler(Linux::IEventHandler* handler, Linux::FileDescriptor fd) override
        {
            handlers.emplace_back(handler, fd);
            return kResultOk;
        }
        tresult PLUGIN_API unregisterEventHandler(Linux::IEventHandler* handler) override
        {
            std::erase_if(handlers, [handler](const auto& entry) { return entry.first == handler; });
            return kResultOk;
        }
        tresult PLUGIN_API registerTimer(Linux::ITimerHandler* handler, Linux::TimerInterval) override
        {
            timers.push_back(handler);
            return kResultOk;
        }
        tresult PLUGIN_API unregisterTimer(Linux::ITimerHandler* handler) override
        {
            std::erase(timers, handler);
            return kResultOk;
        }

        tresult PLUGIN_API queryInterface(const TUID iid, void** object) override
        {
            if (FUnknownPrivate::iidEqual(iid, Linux::IRunLoop::iid))
                *object = static_cast<Linux::IRunLoop*>(this);
            else if (FUnknownPrivate::iidEqual(iid, IPlugFrame::iid) || FUnknownPrivate::iidEqual(iid, FUnknown::iid))
                *object = static_cast<IPlugFrame*>(this);
            else
            {
                *object = nullptr;
                return kNoInterface;
            }
            return kResultOk;
        }
        // Outlives the view.
        uint32 PLUGIN_API addRef() override { return 1; }
        uint32 PLUGIN_API release() override { return 1; }

        // One turn: what the descriptors have, then every timer.
        void turn()
        {
            std::vector<pollfd> descriptors;
            descriptors.reserve(handlers.size());
            for (const auto& [handler, fd] : handlers)
                descriptors.push_back({ fd, POLLIN, 0 });
            poll(descriptors.data(), descriptors.size(), 16);
            const auto ready = handlers;
            for (std::size_t i = 0; i < ready.size(); ++i)
                if (descriptors[i].revents != 0)
                    ready[i].first->onFDIsSet(ready[i].second);
            const auto due = timers;
            for (auto* timer : due)
                timer->onTimer();
        }

    private:
        std::vector<std::pair<Linux::IEventHandler*, Linux::FileDescriptor>> handlers;
        std::vector<Linux::ITimerHandler*> timers;
    };

    // Whether the controller's worker runs (the SDK's executor.rs names it;
    // Linux keeps 15 characters).
    bool workerRuns()
    {
        std::error_code error;
        for (const auto& task : std::filesystem::directory_iterator("/proc/self/task", error))
        {
            std::string name;
            std::getline(std::ifstream(task.path() / "comm"), name);
            if (name == "soundor-control")
                return true;
        }
        return false;
    }

    void runEditor(Instance& instance, ::Window parent)
    {
        Frame frame;
        const IPtr<IPlugView> view = owned(instance.controller->createView(Vst::ViewType::kEditor));
        check(view != nullptr, "create the editor");
        if (view == nullptr)
            return;
        view->setFrame(&frame);
        // NOLINTNEXTLINE(performance-no-int-to-ptr): how VST3 passes an X11 window.
        auto* const window = reinterpret_cast<void*>(parent);
        const bool attached = view->attached(window, kPlatformTypeX11EmbedWindowID) == kResultOk;
        check(attached, "attach the editor");
        if (! attached)
            return;
        const auto deadline = std::chrono::steady_clock::now() + std::chrono::seconds(60);
        while (! workerRuns() && std::chrono::steady_clock::now() < deadline)
            frame.turn();
        check(workerRuns(), "the UI's async method started the controller's worker");
        view->removed();
        view->setFrame(nullptr);
    }

    // libX11 is loaded, and closed before the plugin is: linked, or still
    // open, it would hold what the plugin loads for itself.
    int editorMain(const char* bundle)
    {
        void* const x11 = dlopen("libX11.so.6", RTLD_NOW | RTLD_LOCAL);
        check(x11 != nullptr, "load libX11");
        if (x11 == nullptr)
            return 1;
        const auto openDisplay = reinterpret_cast<decltype(&XOpenDisplay)>(dlsym(x11, "XOpenDisplay"));
        const auto closeDisplay = reinterpret_cast<decltype(&XCloseDisplay)>(dlsym(x11, "XCloseDisplay"));
        const auto rootWindow = reinterpret_cast<decltype(&XDefaultRootWindow)>(dlsym(x11, "XDefaultRootWindow"));
        const auto createWindow = reinterpret_cast<decltype(&XCreateSimpleWindow)>(dlsym(x11, "XCreateSimpleWindow"));
        const auto mapWindow = reinterpret_cast<decltype(&XMapWindow)>(dlsym(x11, "XMapWindow"));
        const auto sync = reinterpret_cast<decltype(&XSync)>(dlsym(x11, "XSync"));
        Display* const display = openDisplay(nullptr);
        check(display != nullptr, "open the X display");
        if (display == nullptr)
            return 1;
        const ::Window parent = createWindow(display, rootWindow(display), 0, 0, 320, 240, 0, 0, 0);
        mapWindow(display, parent);
        sync(display, 0);

        const Module module = load(bundle);
        if (module.factory != nullptr)
        {
            auto host = owned(new Vst::HostApplication());
            Instance instance = create(*module.factory, host, bundle);
            if (instance.controller)
                runEditor(instance, parent);
            destroy(instance);
        }
        closeDisplay(display);
        dlclose(x11);
        unload(module);
        std::printf("the editor, closed and unloaded: %s\n", failures == 0 ? "ok" : "FAILED");
        return failures == 0 ? 0 : 1;
    }
} // namespace

int main(int argc, char** argv)
{
    if (argc < 2)
    {
        std::fprintf(stderr, "usage: soundor_vst3_instances <bundle.vst3>... | --editor <bundle.vst3>\n");
        return 2;
    }
    if (argc == 3 && std::string(argv[1]) == "--editor")
        return editorMain(argv[2]);
    auto host = owned(new Vst::HostApplication());
    std::vector<Module> modules;
    std::vector<Instance> instances;
    for (int i = 1; i < argc; ++i)
    {
        modules.push_back(load(argv[i]));
        if (modules.back().factory == nullptr)
            continue;
        for (int copy = 0; copy < 2; ++copy)
            instances.push_back(
                create(*modules.back().factory, host, std::string(argv[i]) + " #" + std::to_string(copy)));
    }
    // Every instance its own gain (normalized; the plugin's range is 0 to 2).
    for (int round = 0; round < 3; ++round)
        for (std::size_t i = 0; i < instances.size(); ++i)
        {
            const double normalized = 0.1 + 0.1 * static_cast<double>(i);
            const float heard = process(instances[i], normalized);
            check(std::fabs(heard - static_cast<float>(0.5 * 2 * normalized)) < 1e-4f,
                  instances[i].name + ": its own gain (" + std::to_string(heard) + ")");
        }
    if (! instances.empty() && instances.front().componentPoint)
        checkAudition(instances.front());
    // Torn down out of order: every other one first.
    for (std::size_t i = 0; i < instances.size(); i += 2)
        destroy(instances[i]);
    for (auto& instance : instances)
        destroy(instance);
    for (const auto& module : modules)
        unload(module);
    std::printf("%zu instances of %zu modules: %s\n", instances.size(), modules.size(),
                failures == 0 ? "ok" : "FAILED");
    return failures == 0 ? 0 : 1;
}
