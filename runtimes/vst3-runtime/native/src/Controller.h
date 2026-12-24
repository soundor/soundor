#pragma once

// The VST3 edit controller: the plugin's parameters as the host sees them
// (their behaviour from the descriptor's expressions), its persistent state,
// History and factory presets, its Rust controller (processor::
// RustController, through `soundor::export!`'s ABI) and its editor.
//
// Everything runs on the host's UI thread, which is the Rust controller's
// control thread, but wake(), which any thread may call. The controller
// never assumes its processor is in the same process: it learns its state
// from setComponentState() and sends state changes as messages; only the
// features that need shared memory (the Rust controller's audio resources,
// the UI's soundor:midi, native streams) wait for a Link (Link.h).

#include "Descriptor.h"
#include "Link.h"
#include "ParameterHost.h"
#include "Presets.h"
#include "State.h"
#include "Timer.h"

#include <soundor/midi/Midi.h>
#include <soundor/platform/Platform.h>
#include <soundor/processor/RustController.h>

#include <pluginterfaces/gui/iplugview.h>
#include <pluginterfaces/vst/ivstchannelcontextinfo.h>
#include <pluginterfaces/vst/ivstmidicontrollers.h>
#include <public.sdk/source/vst/vsteditcontroller.h>

#include <atomic>
#include <functional>
#include <memory>
#include <set>
#include <vector>

namespace soundor::vst3
{
    namespace Vst = Steinberg::Vst;
    using Steinberg::tresult;

    class Editor;

    class Controller final : public Vst::EditControllerEx1,
                             public Vst::IMidiMapping,
                             public Vst::ChannelContext::IInfoListener,
                             public ParameterTarget,
                             public processor::ControllerServices,
                             public Steinberg::Linux::ITimerHandler
    {
    public:
        explicit Controller(const Plugin& plugin);
        ~Controller() override;
        Controller(const Controller&) = delete;
        Controller& operator=(const Controller&) = delete;
        Controller(Controller&&) = delete;
        Controller& operator=(Controller&&) = delete;

        static Steinberg::FUnknown* create(void* context);

        // IPluginBase, IConnectionPoint
        tresult PLUGIN_API initialize(Steinberg::FUnknown* context) override;
        tresult PLUGIN_API terminate() override;
        tresult PLUGIN_API connect(Vst::IConnectionPoint* other) override;
        tresult PLUGIN_API notify(Vst::IMessage* message) override;

        // IEditController
        tresult PLUGIN_API setComponentState(Steinberg::IBStream* state) override;
        tresult PLUGIN_API setState(Steinberg::IBStream* state) override;
        tresult PLUGIN_API getState(Steinberg::IBStream* state) override;
        tresult PLUGIN_API setParamNormalized(Vst::ParamID tag, Vst::ParamValue value) override;
        Steinberg::IPlugView* PLUGIN_API createView(Steinberg::FIDString name) override;

        // IMidiMapping
        tresult PLUGIN_API getMidiControllerAssignment(Steinberg::int32 busIndex, Steinberg::int16 channel,
                                                       Vst::CtrlNumber midiControllerNumber, Vst::ParamID& id) override;

        // ChannelContext::IInfoListener
        tresult PLUGIN_API setChannelContextInfos(Vst::IAttributeList* attributes) override;

        // ITimerHandler: the run loop's timer, when the host lends one without a view.
        void PLUGIN_API onTimer() override;

        // ParameterTarget
        [[nodiscard]] double plain(std::size_t index) const override;
        void installPlain(std::size_t index, double value) override;
        void notifyPlain(std::size_t index) override;
        void beginHostEdit(std::size_t index) override;
        void endHostEdit(std::size_t index) override;

        // processor::ControllerServices (the Rust controller's)
        void wake() noexcept override;
        double parameter(std::uint32_t index) override;
        void setParameter(std::uint32_t index, double value) override;
        std::string state(std::uint32_t index) override;
        void setState(std::uint32_t index, std::string_view json) override;
        bool history(HistoryAction action) override;
        std::string presets(std::uint32_t operation, std::string_view input) override;
        void editorSessionStarted() noexcept override;
        void editorSessionEnded() noexcept override;
        void editorsChanged(std::uint32_t flags) noexcept override;
        void hookFailed(std::string_view message) noexcept override;

        // For the editor.
        [[nodiscard]] platform::HostSnapshot hostSnapshot() const;
        [[nodiscard]] const Plugin& plugin() const noexcept { return definition; }
        [[nodiscard]] const StateSchema& schema() const noexcept { return stateSchema; }
        [[nodiscard]] StateStore& store() noexcept { return *stateStore; }
        [[nodiscard]] soundor::history::StateHistory& historyManager() noexcept { return stateHistory; }
        [[nodiscard]] Presets& presetService() noexcept { return *factoryPresets; }
        [[nodiscard]] std::span<const std::unique_ptr<ParameterEditor>> editors() const noexcept
        {
            return parameterEditors;
        }
        [[nodiscard]] const std::shared_ptr<processor::RustController>& rustController();
        [[nodiscard]] const std::shared_ptr<Link>& link() const noexcept { return processorLink; }
        [[nodiscard]] const std::shared_ptr<midi::Host>& midiHost() const noexcept { return midi; }
        // The UI's parameter hosts, whose change flags the host's changes mark.
        void addUi(UiParameters* ui);
        void removeUi(UiParameters* ui);
        void editorClosed(Editor* editor);
        // Runs the Rust controller's queue and MIDI's: the editor's tick, and
        // the run loop's timer, call it.
        void pump();

        OBJ_METHODS(Controller, EditControllerEx1)
        DEFINE_INTERFACES
        DEF_INTERFACE(Vst::IMidiMapping)
        DEF_INTERFACE(Vst::ChannelContext::IInfoListener)
        DEF_INTERFACE(Steinberg::Linux::ITimerHandler)
        END_DEFINE_INTERFACES(EditControllerEx1)
        REFCOUNT_METHODS(EditControllerEx1)

    private:
        [[nodiscard]] Vst::Parameter* parameterAt(std::size_t index);
        void markChanged(std::size_t index);
        // `saved`: whether what changed is part of the project.
        void sendState(bool saved);
        void sendPreset();
        // What plays instead of the settings, for the processing.
        void sendAudition();
        // The open editors, for the processing.
        void sendEditors();
        void ensureRustController();
        // Hands the last restore's report to the Rust controller.
        void tellRestored();

        const Plugin& definition;
        StateSchema stateSchema;
        soundor::history::StateHistory stateHistory;
        std::unique_ptr<StateStore> stateStore;
        std::vector<std::unique_ptr<ParameterEditor>> parameterEditors;
        std::unique_ptr<Presets> factoryPresets;
        std::vector<std::function<void()>> stateSubscriptions;
        std::vector<double> plainValues;
        std::set<UiParameters*> uis;
        std::set<Editor*> openEditors;
        std::string hostName;
        std::optional<platform::TrackInfo> track;
        std::shared_ptr<Link> processorLink;
        std::shared_ptr<processor::RustController> controller;
        std::shared_ptr<midi::Host> midi;
        Steinberg::IPtr<Steinberg::Linux::IRunLoop> runLoop;
        // macOS and Windows: a timer of the UI thread's run loop instead.
        std::unique_ptr<Timer> timer;
        std::atomic<bool> woken { false };
        // What the Rust controller last told of the open editors
        // (SoundorEditorsFlags).
        std::uint32_t editorFlags = 0;
        bool restoring = false;
        bool shutDown = false;
    };
} // namespace soundor::vst3
