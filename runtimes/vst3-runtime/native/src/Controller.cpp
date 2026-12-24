#include "Controller.h"

#include "Editor.h"
#include "Log.h"
#include "Processor.h"
#include "StateDocument.h"
#include "Strings.h"

#include <pluginterfaces/base/ibstream.h>
#include <pluginterfaces/vst/ivsteditcontroller.h>
#include <pluginterfaces/vst/ivsthostapplication.h>
#include <pluginterfaces/vst/ivstmessage.h>

#include <algorithm>
#include <array>
#include <cmath>
#include <cstdio>
#include <cstring>
#include <limits>

namespace soundor::vst3
{
    using namespace Steinberg;

    namespace
    {
        // A Soundor parameter as VST3 sees it: the descriptor's behaviour
        // (mapping, step, text) throughout, so a host's text and its
        // normalized positions are the plugin's own, with the editor closed.
        class SoundorParameter final : public Vst::Parameter
        {
        public:
            SoundorParameter(const Plugin& plugin, std::size_t parameter) : definition(plugin), index(parameter)
            {
                const auto& declared = plugin.parameters[parameter];
                const auto& about = declared.info;
                info.id = declared.vstId;
                copyString128(about.label, info.title);
                copyString128(about.label, info.shortTitle);
                copyString128(about.unit, info.units);
                info.stepCount = declared.stepCount;
                info.defaultNormalizedValue = plugin.toNormalized(parameter, about.defaultValue);
                info.unitId = declared.unit;
                info.flags = 0;
                if (about.access == parameters::Access::Automatable)
                    info.flags |= Vst::ParameterInfo::kCanAutomate;
                if (about.access == parameters::Access::ReadOnly)
                    info.flags |= Vst::ParameterInfo::kIsReadOnly;
                if (about.type == parameters::Type::Choice)
                    info.flags |= Vst::ParameterInfo::kIsList;
                if (about.role == "bypass")
                    info.flags |= Vst::ParameterInfo::kIsBypass;
                setNormalized(info.defaultNormalizedValue);
            }

            void toString(Vst::ParamValue normalized, Vst::String128 string) const override
            {
                try
                {
                    copyString128(definition.format(index, definition.toValue(index, normalized)), string);
                }
                catch (...)
                {
                    string[0] = 0;
                }
            }

            bool fromString(const Vst::TChar* string, Vst::ParamValue& normalized) const override
            {
                try
                {
                    const auto value = definition.parse(index, utf8(string));
                    if (! value)
                        return false;
                    normalized = definition.toNormalized(index, *value);
                    return true;
                }
                catch (...)
                {
                    return false;
                }
            }

            [[nodiscard]] Vst::ParamValue toPlain(Vst::ParamValue normalized) const override
            {
                return definition.toValue(index, std::clamp(normalized, 0.0, 1.0));
            }

            [[nodiscard]] Vst::ParamValue toNormalized(Vst::ParamValue plain) const override
            {
                return definition.toNormalized(index, definition.constrain(index, plain));
            }

        private:
            const Plugin& definition;
            std::size_t index;
        };

        std::string readAll(IBStream* stream)
        {
            std::string out;
            if (stream == nullptr)
                return out;
            char buffer[65536];
            while (true)
            {
                int32 read = 0;
                if (stream->read(buffer, sizeof buffer, &read) != kResultOk || read <= 0)
                    break;
                out.append(buffer, static_cast<std::size_t>(read));
                if (out.size() > maxSnapshotBytes)
                    return {};
            }
            return out;
        }
    } // namespace

    Controller::Controller(const Plugin& plugin)
        : definition(plugin), stateSchema(plugin), stateStore(std::make_unique<StateStore>(stateHistory))
    {
        plainValues.reserve(plugin.parameters.size());
        for (const auto& parameter : plugin.parameters)
            plainValues.push_back(parameter.info.defaultValue);
        for (std::size_t i = 0; i < stateSchema.size(); ++i)
        {
            const auto& field = stateSchema.field(i);
            stateStore->initialize(
                field.name, field.defaultJson,
                [this, i](const std::string& json)
                {
                    if (stateSchema.canonical(i, std::string_view(json)) != json)
                        throw std::invalid_argument("state." + stateSchema.field(i).name
                                                    + ": not canonical state JSON");
                },
                field.lifetime);
        }
        for (std::size_t i = 0; i < plugin.parameters.size(); ++i)
            parameterEditors.push_back(std::make_unique<ParameterEditor>(plugin, i, *this, stateHistory));
        factoryPresets = std::make_unique<Presets>(plugin, parameterEditors, *stateStore, stateHistory);
        factoryPresets->onLoaded(
            [this](const PresetRef& preset)
            {
                if (controller != nullptr)
                    controller->presetLoaded(Presets::writeRef(preset));
            });
        factoryPresets->onSelectionChanged([this] { sendPreset(); });
        factoryPresets->onAuditionChanged(
            [this]
            {
                sendAudition();
                if (controller != nullptr)
                    controller->auditionChanged(factoryPresets->auditionJson());
            });
        // The user's preset files, in their documents.
        if (auto folder = PresetFolder::forPlugin(plugin); ! folder.empty())
            factoryPresets->useFolder(std::make_unique<PresetFolder>(std::move(folder), plugin.presetExtension),
                                      stateSchema, migrateDocument);
        // Every state change, from any path, reaches the processor whole.
        for (std::size_t i = 0; i < stateSchema.size(); ++i)
            stateSubscriptions.push_back(stateStore->subscribe(
                stateSchema.field(i).name, [this, saved = stateSchema.field(i).lifetime == Lifetime::Persistent](
                                               const std::string&) { sendState(saved); }));
    }

    Controller::~Controller()
    {
        if (controller != nullptr)
            controller->shutdown();
        controller.reset();
        for (auto& unsubscribe : stateSubscriptions)
            unsubscribe();
    }

    FUnknown* Controller::create(void*)
    {
        const auto* described = soundor::vst3::plugin();
        if (described == nullptr)
            return nullptr;
        return static_cast<Vst::IEditController*>(new Controller(*described));
    }

    tresult PLUGIN_API Controller::initialize(FUnknown* context)
    {
        const auto result = EditControllerEx1::initialize(context);
        if (result != kResultOk)
            return result;
        if (const FUnknownPtr<Vst::IHostApplication> app(context); app)
        {
            Vst::String128 name {};
            if (app->getName(name) == kResultOk)
            {
                name[127] = 0;
                hostName = utf8(name);
            }
        }
        // Units: the root, then one per parameter group. Factory presets are
        // the plugin's own (soundor:presets), not a program list.
        addUnit(new Vst::Unit(u"Root", Vst::kRootUnitId, Vst::kNoParentUnitId, Vst::kNoProgramListId));
        for (const auto& group : definition.groups)
        {
            Vst::String128 name {};
            copyString128(group.label, name);
            addUnit(new Vst::Unit(name, group.unit, Vst::kRootUnitId));
        }
        for (std::size_t i = 0; i < definition.parameters.size(); ++i)
            parameters.addParameter(new SoundorParameter(definition, i));
        // MIDI controllers, pitch bend and channel pressure reach VST3
        // plugins as parameters (IMidiMapping): hidden ones, one for each.
        if (definition.midiInput)
            for (int channel = 0; channel < 16; ++channel)
                for (int controllerNumber = 0; controllerNumber < midiControllersPerChannel; ++controllerNumber)
                {
                    Vst::ParameterInfo info {};
                    info.id = midiParameterId(channel, controllerNumber);
                    const auto title =
                        "MIDI " + std::to_string(channel + 1) + " CC " + std::to_string(controllerNumber);
                    copyString128(title, info.title);
                    copyString128(title, info.shortTitle);
                    info.flags = Vst::ParameterInfo::kIsHidden | Vst::ParameterInfo::kCanAutomate;
                    info.defaultNormalizedValue = controllerNumber == Vst::kPitchBend ? 0.5 : 0;
                    parameters.addParameter(info);
                }
        // A run loop without a view, where the host lends one: the Rust
        // controller's scheduled work then runs with the editor closed.
        if (context != nullptr)
        {
            Linux::IRunLoop* loop = nullptr;
            if (context->queryInterface(Linux::IRunLoop::iid, reinterpret_cast<void**>(&loop)) == kResultOk
                && loop != nullptr)
            {
                runLoop = owned(loop);
                runLoop->registerTimer(this, 16);
            }
        }
#if ! SMTG_OS_LINUX
        // macOS and Windows hosts lend none: the UI thread's run loop, always.
        if (! runLoop)
            timer = Timer::create(16, [this]() { pump(); });
#endif
        return kResultOk;
    }

    tresult PLUGIN_API Controller::terminate()
    {
        shutDown = true;
        timer.reset();
        if (runLoop)
            runLoop->unregisterTimer(this);
        runLoop = nullptr;
        for (auto* editor : std::vector<Editor*>(openEditors.begin(), openEditors.end()))
            editor->controllerGone();
        openEditors.clear();
        if (controller != nullptr)
            controller->shutdown();
        controller.reset();
        midi.reset();
        processorLink.reset();
        return EditControllerEx1::terminate();
    }

    tresult PLUGIN_API Controller::setChannelContextInfos(Vst::IAttributeList* attributes)
    {
        namespace channel = Vst::ChannelContext;
        if (attributes == nullptr)
            return kInvalidArgument;

        const auto readString = [attributes](Vst::IAttributeList::AttrID key,
                                             Vst::IAttributeList::AttrID lengthKey) -> std::optional<std::string>
        {
            int64 length = 0;
            attributes->getInt(lengthKey, length);
            constexpr int64 maxLength = 65535;
            const auto capacity = static_cast<std::size_t>(std::clamp(length, int64 { 127 }, maxLength) + 1);
            std::vector<Vst::TChar> text(capacity);
            const auto bytes = static_cast<uint32>(text.size() * sizeof(Vst::TChar));
            if (attributes->getString(key, text.data(), bytes) != kResultOk)
                return std::nullopt;
            text.back() = 0;
            return utf8(text.data());
        };
        platform::TrackInfo info;
        info.name = readString(channel::kChannelNameKey, channel::kChannelNameLengthKey);
        info.id = readString(channel::kChannelUIDKey, channel::kChannelUIDLengthKey);
        int64 value = 0;
        if (attributes->getInt(channel::kChannelIndexKey, value) == kResultOk && value > 0
            && value <= std::numeric_limits<int>::max())
            info.index = static_cast<int>(value);
        if (attributes->getInt(channel::kChannelColorKey, value) == kResultOk)
        {
            const auto color = static_cast<channel::ColorSpec>(value);
            std::array<char, 10> rgba {};
            std::snprintf(rgba.data(), rgba.size(), "#%02x%02x%02x%02x", static_cast<unsigned>(channel::GetRed(color)),
                          static_cast<unsigned>(channel::GetGreen(color)),
                          static_cast<unsigned>(channel::GetBlue(color)),
                          static_cast<unsigned>(channel::GetAlpha(color)));
            info.color = rgba.data();
        }
        track = info == platform::TrackInfo {} ? std::nullopt : std::optional { std::move(info) };
        return kResultOk;
    }

    platform::HostSnapshot Controller::hostSnapshot() const
    {
        platform::HostSnapshot out;
        out.hostName = hostName;
        out.track = track;
        out.samplePrecision = "float32";
        const auto shared = processorLink != nullptr ? processorLink->host : nullptr;
        if (shared == nullptr)
            return out;
        out.sampleRate = shared->sampleRate.load(std::memory_order_relaxed);
        out.blockSize = shared->blockSize.load(std::memory_order_relaxed);
        switch (shared->processingMode.load(std::memory_order_relaxed))
        {
            case Vst::kRealtime:
                out.processingMode = "realtime";
                break;
            case Vst::kPrefetch:
                out.processingMode = "prefetch";
                break;
            case Vst::kOffline:
                out.processingMode = "offline";
                break;
            default:
                break;
        }
        if (! shared->known.load(std::memory_order_acquire))
            return out;
        platform::Transport transport;
        transport.playing = shared->playing.load(std::memory_order_relaxed);
        transport.recording = shared->recording.load(std::memory_order_relaxed);
        transport.looping = shared->looping.load(std::memory_order_relaxed);
        transport.bpm = shared->bpm.load(std::memory_order_relaxed);
        transport.timeSignatureNumerator = shared->numerator.load(std::memory_order_relaxed);
        transport.timeSignatureDenominator = shared->denominator.load(std::memory_order_relaxed);
        transport.ppqPosition = shared->ppq.load(std::memory_order_relaxed);
        transport.barStartPpq = shared->barStart.load(std::memory_order_relaxed);
        transport.timeInSeconds = shared->seconds.load(std::memory_order_relaxed);
        transport.timeInSamples = shared->samples.load(std::memory_order_relaxed);
        if (const double start = shared->loopStart.load(std::memory_order_relaxed); std::isfinite(start))
            transport.loopStartPpq = start;
        if (const double end = shared->loopEnd.load(std::memory_order_relaxed); std::isfinite(end))
            transport.loopEndPpq = end;
        if (const double fps = shared->frameRate.load(std::memory_order_acquire); fps > 0)
            transport.timecode =
                platform::Timecode { fps, shared->dropFrame.load(std::memory_order_relaxed),
                                     static_cast<double>(shared->smpteOffset.load(std::memory_order_relaxed)) };
        out.transport = transport;
        return out;
    }

    tresult PLUGIN_API Controller::connect(Vst::IConnectionPoint* other)
    {
        const auto result = EditControllerEx1::connect(other);
        // An editor that opened before there was a processor to tell.
        if (result == kResultOk && editorFlags != 0)
            sendEditors();
        if (result == kResultOk && factoryPresets->audition())
            sendAudition();
        return result;
    }

    tresult PLUGIN_API Controller::notify(Vst::IMessage* message)
    {
        if (message == nullptr)
            return kInvalidArgument;
        if (std::strcmp(message->getMessageID(), "soundor.link") != 0)
            return EditControllerEx1::notify(message);
        int64 module = 0;
        int64 token = 0;
        if (message->getAttributes()->getInt("module", module) != kResultOk
            || message->getAttributes()->getInt("token", token) != kResultOk)
            return kInvalidArgument;
        // Another binary's processor (another process, or another plugin):
        // nothing is shared.
        if (module != moduleIdentity() || processorLink != nullptr)
            return kResultOk;
        processorLink = resolveLink(static_cast<std::uint64_t>(token));
        if (processorLink != nullptr && processorLink->rust != nullptr && processorLink->rust->valid())
            midi = std::make_shared<midi::Host>(processorLink->rust->nativeHandle(), midi::linkedMidi());
        ensureRustController();
        return kResultOk;
    }

    void Controller::ensureRustController()
    {
        if (controller != nullptr || shutDown)
            return;
        void* handle = processorLink != nullptr && processorLink->rust != nullptr && processorLink->rust->valid()
                           ? processorLink->rust->nativeHandle()
                           : nullptr;
        controller =
            std::make_shared<processor::RustController>(std::span<const std::uint8_t>(definition.controllerDescriptor),
                                                        processor::linkedRustController(), *this, handle);
        if (controller->present() && ! controller->active())
            log("Soundor: " + controller->error());
        // Before anything else it hears of.
        controller->initialized();
        if (controller->active() && stateStore->lastRestore().first > 0)
            tellRestored();
    }

    void Controller::editorSessionStarted() noexcept
    {
        try
        {
            stateStore->beginEditorSession();
        }
        catch (const std::exception& error)
        {
            hookFailed(error.what());
        }
    }

    void Controller::editorSessionEnded() noexcept
    {
        try
        {
            // One the Rust controller started: an editor's ended with it.
            factoryPresets->endAudition();
            stateStore->endEditorSession();
        }
        catch (const std::exception& error)
        {
            hookFailed(error.what());
        }
    }

    void Controller::editorsChanged(std::uint32_t flags) noexcept
    {
        editorFlags = flags;
        sendEditors();
    }

    void Controller::hookFailed(std::string_view message) noexcept
    {
        try
        {
            log("Soundor: a hook of the Rust controller failed: " + std::string(message));
        }
        catch (...)
        {
            // Nothing to say it with.
            return;
        }
    }

    void Controller::tellRestored()
    {
        const auto outcome = controller->restored(stateStore->lastRestore().second);
        if (! outcome.ok)
            log("Soundor: the Rust controller's restored() failed: " + outcome.message);
    }

    const std::shared_ptr<processor::RustController>& Controller::rustController()
    {
        ensureRustController();
        return controller;
    }

    tresult PLUGIN_API Controller::setComponentState(IBStream* state)
    {
        const auto text = readAll(state);
        StateDocument document;
        try
        {
            document = readStateDocument(definition, stateSchema, text, migrateDocument);
        }
        catch (const std::exception& error)
        {
            log(std::string("Soundor: the controller could not read the saved state: ") + error.what());
            return kResultFalse;
        }
        for (const auto& [path, why] : document.report.unmigrated)
            log(std::string("Soundor: ").append(path).append(" was read without its migration: ").append(why));
        restoring = true;
        bool restored = false;
        try
        {
            for (std::size_t i = 0; i < document.parameters.size(); ++i)
            {
                const double value = definition.constrain(i, document.parameters[i]);
                plainValues[i] = value;
                EditControllerEx1::setParamNormalized(definition.parameters[i].vstId,
                                                      definition.toNormalized(i, value));
                markChanged(i);
            }
            stateStore->resetGestures();
            stateStore->replace(document.state);
            // Its entries are of the values the restore replaced.
            stateHistory.clear();
            stateStore->restored(json::write(document.report.toJson()));
            restored = true;
            factoryPresets->restored(document.preset);
        }
        catch (const std::exception& error)
        {
            log(std::string("Soundor: the saved state could not be applied: ") + error.what());
        }
        restoring = false;
        // The host loaded the state, but nothing says it reads the values
        // back: tell it they changed, as JUCE's wrapper does.
        if (componentHandler != nullptr)
            componentHandler->restartComponent(Vst::kParamValuesChanged);
        // A controller created later hears of this restore when it is.
        if (controller == nullptr)
            ensureRustController();
        else if (restored)
            tellRestored();
        return kResultOk;
    }

    // The controller keeps nothing of its own: the component's state is the
    // plugin's whole state.
    tresult PLUGIN_API Controller::setState(IBStream*)
    {
        return kResultOk;
    }
    tresult PLUGIN_API Controller::getState(IBStream*)
    {
        return kResultOk;
    }

    tresult PLUGIN_API Controller::setParamNormalized(Vst::ParamID tag, Vst::ParamValue value)
    {
        const auto result = EditControllerEx1::setParamNormalized(tag, value);
        if (const auto index = definition.indexOf(tag))
        {
            plainValues[*index] = definition.toValue(*index, std::clamp(value, 0.0, 1.0));
            markChanged(*index);
        }
        return result;
    }

    IPlugView* PLUGIN_API Controller::createView(FIDString name)
    {
        if (name == nullptr || std::strcmp(name, Vst::ViewType::kEditor) != 0 || shutDown)
            return nullptr;
        ensureRustController();
        auto* editor = new Editor(*this);
        openEditors.insert(editor);
        return editor;
    }

    void Controller::editorClosed(Editor* editor)
    {
        openEditors.erase(editor);
    }

    tresult PLUGIN_API Controller::getMidiControllerAssignment(int32 busIndex, int16 channel,
                                                               Vst::CtrlNumber midiControllerNumber, Vst::ParamID& id)
    {
        if (! definition.midiInput || busIndex != 0 || channel < 0 || channel > 15 || midiControllerNumber < 0
            || midiControllerNumber >= midiControllersPerChannel)
            return kResultFalse;
        id = midiParameterId(channel, midiControllerNumber);
        return kResultTrue;
    }

    void PLUGIN_API Controller::onTimer()
    {
        pump();
    }

    void Controller::pump()
    {
        if (shutDown)
            return;
        if (midi != nullptr)
            midi->pump();
        if (controller != nullptr)
        {
            woken.store(false);
            if (controller->pump())
                woken.store(true);
        }
    }

    Vst::Parameter* Controller::parameterAt(std::size_t index)
    {
        return getParameterObject(definition.parameters[index].vstId);
    }

    void Controller::markChanged(std::size_t index)
    {
        for (auto* ui : uis)
            ui->changes().markChanged(index);
    }

    void Controller::addUi(UiParameters* ui)
    {
        uis.insert(ui);
    }
    void Controller::removeUi(UiParameters* ui)
    {
        uis.erase(ui);
    }

    double Controller::plain(std::size_t index) const
    {
        return plainValues[index];
    }

    void Controller::installPlain(std::size_t index, double value)
    {
        plainValues[index] = value;
        if (auto* parameter = parameterAt(index))
            parameter->setNormalized(definition.toNormalized(index, value));
    }

    void Controller::notifyPlain(std::size_t index)
    {
        const auto& parameter = definition.parameters[index];
        performEdit(parameter.vstId, definition.toNormalized(index, plainValues[index]));
        markChanged(index);
    }

    void Controller::beginHostEdit(std::size_t index)
    {
        beginEdit(definition.parameters[index].vstId);
    }
    void Controller::endHostEdit(std::size_t index)
    {
        endEdit(definition.parameters[index].vstId);
    }

    void Controller::sendState(bool saved)
    {
        if (restoring || shutDown)
            return;
        auto* message = allocateMessage();
        if (message == nullptr)
            return;
        try
        {
            const auto values = json::write(stateSchema.write(stateStore->snapshot(), StateSchema::Scope::All));
            message->setMessageID("soundor.state");
            message->getAttributes()->setBinary("values", values.data(), static_cast<uint32>(values.size()));
            sendMessage(message);
            // The host's parameters do not show it: the project is modified.
            if (saved)
                setDirty(true);
        }
        catch (const std::exception& error)
        {
            log(std::string("Soundor: the state could not be sent to the processor: ") + error.what());
        }
        message->release();
    }

    void Controller::sendPreset()
    {
        if (restoring || shutDown)
            return;
        auto* message = allocateMessage();
        if (message == nullptr)
            return;
        const auto selection = factoryPresets->savedJson();
        message->setMessageID("soundor.preset");
        message->getAttributes()->setBinary("selection", selection.data(), static_cast<uint32>(selection.size()));
        sendMessage(message);
        // A selection that changes no value still changes the project.
        setDirty(true);
        message->release();
    }

    void Controller::sendEditors()
    {
        if (shutDown)
            return;
        auto* message = allocateMessage();
        if (message == nullptr)
            return;
        // A message, as the processor may be in another process.
        message->setMessageID("soundor.editors");
        message->getAttributes()->setInt("flags", static_cast<int64>(editorFlags));
        sendMessage(message);
        message->release();
    }

    void Controller::sendAudition()
    {
        if (shutDown)
            return;
        auto* message = allocateMessage();
        if (message == nullptr)
            return;
        // The project does not change: nothing is dirty.
        const auto audition = factoryPresets->auditionMessage();
        message->setMessageID("soundor.audition");
        message->getAttributes()->setBinary("audition", audition.data(), static_cast<uint32>(audition.size()));
        sendMessage(message);
        message->release();
    }

    // ── The Rust controller's services ───────────────────────────────────────

    void Controller::wake() noexcept
    {
        woken.store(true);
    }

    double Controller::parameter(std::uint32_t index)
    {
        return parameterEditors.at(index)->get();
    }

    void Controller::setParameter(std::uint32_t index, double value)
    {
        const Presets::ControllerWrite write(*factoryPresets);
        parameterEditors.at(index)->set(value);
    }

    std::string Controller::state(std::uint32_t index)
    {
        return stateStore->get(stateSchema.field(index).name);
    }

    void Controller::setState(std::uint32_t index, std::string_view json)
    {
        const Presets::ControllerWrite write(*factoryPresets);
        stateStore->set(stateSchema.field(index).name, stateSchema.canonical(index, json));
    }

    bool Controller::history(HistoryAction action)
    {
        switch (action)
        {
            case HistoryAction::Undo:
                if (! stateHistory.canUndo())
                    return false;
                stateHistory.undo();
                return true;
            case HistoryAction::Redo:
                if (! stateHistory.canRedo())
                    return false;
                stateHistory.redo();
                return true;
            case HistoryAction::CanUndo:
                return stateHistory.canUndo();
            case HistoryAction::CanRedo:
                return stateHistory.canRedo();
        }
        return false;
    }

    std::string Controller::presets(std::uint32_t operation, std::string_view input)
    {
        return factoryPresets->operation(operation, input);
    }
} // namespace soundor::vst3
