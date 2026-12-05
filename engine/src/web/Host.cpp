// soundor:host: host and transport snapshots from the backend's HostInfo,
// re-read every tick and delivered to subscribers when they change, and
// openURL(), through the backend's UrlOpener.

#include "modules/Embedded.h"
#include "platform/UrlOpener.h"
#include "web/Functions.h"

#include <optional>
#include <string>

namespace soundor::inline SOUNDOR_ABI_NAMESPACE::web
{
    namespace
    {
        const char hostListenerKey = 0;

        namespace bind = js::bind;
        using bind::ContextState;

        jsi::Value makeSnapshot(ContextState& context, const platform::HostSnapshot& snapshot)
        {
            bind::ObjectBuilder object(context);
            object.set("sampleRate", jsi::Value(snapshot.sampleRate));
            object.set("blockSize", jsi::Value(snapshot.blockSize));
            object.set("hostName", bind::write(context, snapshot.hostName));
            if (snapshot.hostVersion)
                object.set("hostVersion", bind::write(context, *snapshot.hostVersion));
            object.set("samplePrecision", bind::write(context, snapshot.samplePrecision));
            object.set("processingMode", bind::write(context, snapshot.processingMode));
            if (snapshot.track)
            {
                bind::ObjectBuilder track(context);
                if (snapshot.track->name)
                    track.set("name", bind::write(context, *snapshot.track->name));
                if (snapshot.track->color)
                    track.set("color", bind::write(context, *snapshot.track->color));
                if (snapshot.track->index)
                    track.set("index", jsi::Value(*snapshot.track->index));
                if (snapshot.track->id)
                    track.set("id", bind::write(context, *snapshot.track->id));
                object.set("track", track.release());
            }
            if (snapshot.transport.has_value())
            {
                const auto& t = *snapshot.transport;
                bind::ObjectBuilder transport(context);
                transport.set("playing", jsi::Value(t.playing));
                transport.set("recording", jsi::Value(t.recording));
                transport.set("looping", jsi::Value(t.looping));
                transport.set("bpm", jsi::Value(t.bpm));
                bind::ObjectBuilder signature(context);
                signature.set("numerator", jsi::Value(t.timeSignatureNumerator));
                signature.set("denominator", jsi::Value(t.timeSignatureDenominator));
                transport.set("timeSignature", signature.release());
                transport.set("ppqPosition", jsi::Value(t.ppqPosition));
                transport.set("barStartPpq", jsi::Value(t.barStartPpq));
                transport.set("timeInSeconds", jsi::Value(t.timeInSeconds));
                transport.set("timeInSamples", jsi::Value(double(t.timeInSamples)));
                if (t.loopStartPpq)
                    transport.set("loopStartPpq", jsi::Value(*t.loopStartPpq));
                if (t.loopEndPpq)
                    transport.set("loopEndPpq", jsi::Value(*t.loopEndPpq));
                if (t.timecode)
                {
                    bind::ObjectBuilder timecode(context);
                    timecode.set("framesPerSecond", jsi::Value(t.timecode->framesPerSecond));
                    timecode.set("dropFrame", jsi::Value(t.timecode->dropFrame));
                    if (t.timecode->smpteOffsetSubframes)
                        timecode.set("smpteOffsetSubframes", jsi::Value(*t.timecode->smpteOffsetSubframes));
                    transport.set("timecode", timecode.release());
                }
                object.set("transport", transport.release());
            }
            else
            {
                object.set("transport", jsi::Value::null());
            }
            return object.release();
        }

        // hostSnapshot() → the current snapshot (defaults without a HostInfo).
        jsi::Value hostSnapshot(ContextState& context, const jsi::Value&, const jsi::Value*, std::size_t)
        {
            auto* state = stateOf(context);
            if (state == nullptr)
                return jsi::Value::null();
            const auto snapshot =
                state->services.hostInfo != nullptr ? state->services.hostInfo->snapshot() : platform::HostSnapshot {};
            return makeSnapshot(context, snapshot);
        }

        jsi::Value setHostListener(ContextState& context, const jsi::Value&, const jsi::Value* args, std::size_t count)
        {
            if (count < 1 || ! bind::isFunction(context, args[0]))
                bind::throwTypeError(context, "setHostListener() expects a function");
            bind::retainValue(context, &hostListenerKey, jsi::Value(context.rt, args[0]));
            return jsi::Value::undefined();
        }

        // openURL(url) → a promise: hands `url` (checked by host.js: http:,
        // https: or mailto:) to the backend's UrlOpener, if input the user
        // just gave activated the view, and settles once the system took it.
        jsi::Value openURL(ContextState& context, const jsi::Value&, const jsi::Value* args, std::size_t count)
        {
            auto& state = requireState(context);
            if (count < 1 || ! args[0].isString())
                bind::throwInternalError(context, "openURL() misused");
            std::string url = bind::toString(context, args[0]);
            std::uint64_t id = 0;
            jsi::Value promise = state.beginOperation(context, "openURL", id);
            if (state.services.urlOpener == nullptr)
            {
                state.reject(id, "DOMException:NotSupportedError", "openURL(): this runtime cannot open URLs");
                return promise;
            }
            if (! platform::isOpenableUrl(url))
            {
                state.reject(id, "TypeError", "openURL(): only http:, https: and mailto: URLs can be opened");
                return promise;
            }
            if (! state.services.consumeUserActivation || ! state.services.consumeUserActivation())
            {
                state.reject(id, "DOMException:NotAllowedError",
                             "openURL(): only in response to user input (a press, a key or an accessibility action)");
                return promise;
            }
            // The completion may run on any thread: it carries only the id
            // and the plain C++ result to the UI thread.
            auto complete = [completions = state.completions, id](std::optional<std::string> error)
            {
                completions->post(
                    [id, error = std::move(error)](State& ui, ContextState&)
                    {
                        if (error)
                            ui.reject(id, "Error", "openURL(): " + *error);
                        else
                            ui.resolve(id, [](ContextState&) { return jsi::Value::undefined(); });
                    });
            };
            state.services.urlOpener->open(std::move(url), std::move(complete));
            return promise;
        }

        const PublicModule modules[] = {
            { "soundor:fs", &embedded::fsModule },
            { "soundor:host", &embedded::hostModule },
            { "soundor:storage", &embedded::storageModule },
        };
    } // namespace

    std::vector<NativeFunction> hostFunctions()
    {
        return {
            { "hostSnapshot", hostSnapshot, 0 },
            { "setHostListener", setHostListener, 1 },
            { "openURL", openURL, 1 },
        };
    }

    std::span<const PublicModule> publicModules()
    {
        return modules;
    }

    void dispatchHostChanges(js::bind::ContextState& context, State& state)
    {
        if (state.services.hostInfo == nullptr)
            return;
        const jsi::Value* retained = js::bind::retainedValue(context, &hostListenerKey);
        if (retained == nullptr || ! js::bind::isFunction(context, *retained))
            return; // nobody imported soundor:host
        auto snapshot = state.services.hostInfo->snapshot();
        if (state.lastHostSnapshot == snapshot)
            return;
        state.lastHostSnapshot = snapshot;
        // Held for the call: a subscriber may replace the listener.
        const jsi::Function listener = retained->getObject(context.rt).getFunction(context.rt);
        const jsi::Value argument = makeSnapshot(context, snapshot);
        js::bind::call(context, listener, jsi::Value::undefined(), std::span(&argument, 1),
                       "soundor:host dispatch failed");
    }
} // namespace soundor::inline SOUNDOR_ABI_NAMESPACE::web
