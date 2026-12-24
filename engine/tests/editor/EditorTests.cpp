#include <soundor/editor/Editor.h>
#include <soundor/native/SoundorNative.h>
#include <soundor/platform/Resources.h>
#include <soundor/render/Compositor.h>

#include <doctest/doctest.h>

#include <algorithm>
#include <chrono>
#include <cstdint>
#include <filesystem>
#include <fstream>
#include <functional>
#include <memory>
#include <optional>
#include <stdexcept>
#include <string>
#include <string_view>
#include <thread>
#include <vector>

using namespace soundor;

namespace
{
    struct Target final : render::RasterTarget
    {
        render::RasterSurface pixels;
        int presents = 0;
        Pixels acquire(int width, int height) override
        {
            const bool resized = pixels.resize(width, height);
            return { pixels.bitmap(), ! resized };
        }
        void present(const render::Region&) override { ++presents; }
    };

    // An editor without a native view: the CPU compositor, no native input,
    // no accessibility; what the Editor asks of it is recorded.
    struct Window final : editor::Platform
    {
        State current { .size = { 800, 600 }, .pixelScale = 2, .visible = true, .focused = true };
        std::vector<ui::Cursor> cursors;
        std::vector<ui::Size> requests;
        std::vector<editor::Placement> placements;
        std::vector<bool> scaledOnGpu;
        int presses = 0;
        std::function<void(ui::Size)> onRequest;

        State state() override { return current; }
        void setCursor(ui::Cursor cursor) override { cursors.push_back(cursor); }
        ui::Size holdSize(ui::Size wanted) override { return { std::min(wanted.width, 1000.0F), wanted.height }; }
        void requestSize(ui::Size wanted) override
        {
            requests.push_back(wanted);
            if (onRequest)
                onRequest(wanted);
        }
        float surfaceScale(float wanted, bool gpu) override
        {
            scaledOnGpu.push_back(gpu);
            return wanted;
        }
        void placed(const editor::Placement& placement) override { placements.push_back(placement); }
        void pressed() override { ++presses; }
    };

    editor::Editor::Options optionsFor(Target& target, bool scale = true)
    {
        editor::Editor::Options options;
        options.layout = { .size = { 400, 300 },
                           .resizable = true,
                           .resize = scale ? editor::Layout::Resize::Scale : editor::Layout::Resize::Layout };
        options.canRequestSize = true;
        options.raster = &target;
        options.nativeInput = false;
        options.name = "Test";
        options.runtimeName = "Test";
        return options;
    }

    // A controller behind the ABI's table that writes down what it is told.
    struct Controller final : private processor::ControllerServices
    {
        struct Told
        {
            std::uint32_t event;
            std::uint64_t id;
            SoundorEditorState state;
        };

        Controller()
        {
            const processor::RustControllerFunctions functions {
                .info = [](SoundorControllerInfo* info) -> std::int32_t
                {
                    *info = { sizeof(SoundorControllerInfo), SOUNDOR_CONTROLLER_ABI_VERSION,      1, 0,
                              native::controllerDescriptor,  sizeof(native::controllerDescriptor) };
                    return 0;
                },
                .create = [](const SoundorControllerHost* services, void* self) -> void*
                {
                    static_cast<Controller*>(self)->host = *services;
                    return self;
                },
                .destroy = [](void*) {},
                .call = [](void*, std::uint32_t, const std::uint8_t*, std::size_t, SoundorWriter) -> std::int32_t
                { return 0; },
                .start = [](void*, std::uint32_t, std::uint64_t, const std::uint8_t*, std::size_t,
                            SoundorWriter) -> std::int32_t { return 0; },
                .cancel = [](void*, std::uint64_t) {},
                .run = [](void*, std::uint64_t*, SoundorWriter) -> std::int32_t { return 0; },
                .restored = [](void*, const std::uint8_t*, std::size_t, SoundorWriter) -> std::int32_t { return 0; },
                .initialized = [](void*, SoundorWriter) -> std::int32_t { return 0; },
                .editor = [](void* handle, std::uint32_t event, std::uint64_t id, const SoundorEditorState* state,
                             SoundorWriter) -> std::int32_t
                {
                    auto& self = *static_cast<Controller*>(handle);
                    self.told.push_back({ event, id, state != nullptr ? *state : SoundorEditorState {} });
                    self.order.emplace_back(event == SOUNDOR_EDITOR_OPENED   ? "opened"
                                            : event == SOUNDOR_EDITOR_CLOSED ? "closed"
                                                                             : "changed");
                    if (self.onEditor)
                        self.onEditor(self.told.back());
                    return 0;
                },
                .presetLoaded = [](void*, const std::uint8_t*, std::size_t, SoundorWriter) -> std::int32_t
                { return 0; },
                .auditionChanged = [](void*, const std::uint8_t*, std::size_t, SoundorWriter) -> std::int32_t
                { return 0; },
            };
            hosted = std::make_shared<processor::RustController>(
                native::controllerDescriptor, functions, static_cast<processor::ControllerServices&>(*this), this);
            REQUIRE(hosted->active());
        }

        [[nodiscard]] std::int32_t request(std::uint64_t id, double width, double height) const
        {
            return host.requestEditorSize(host.user, id, width, height);
        }

        SoundorControllerHost host {};
        std::shared_ptr<processor::RustController> hosted;
        std::vector<Told> told;
        std::vector<std::string> order;
        std::function<void(const Told&)> onEditor;

    private:
        void wake() noexcept override {}
        double parameter(std::uint32_t) override { return 0; }
        void setParameter(std::uint32_t, double) override {}
        std::string state(std::uint32_t) override { return "null"; }
        void setState(std::uint32_t, std::string_view) override {}
        bool history(HistoryAction) override { return false; }
        std::string presets(std::uint32_t, std::string_view) override { return {}; }
    };

    editor::Editor::Options optionsFor(Target& target, const Controller& controller)
    {
        auto options = optionsFor(target);
        options.controller = controller.hosted;
        return options;
    }
} // namespace

TEST_SUITE("editor")
{
    TEST_CASE("a frame places the UI, ticks the runtime and renders")
    {
        Target target;
        Window window;
        editor::Editor editor(window, optionsFor(target));
        editor.frame();

        auto& surface = editor.runtime().surface();
        // 800×600 over 400×300: a zoom of 2.
        CHECK(surface.size().width == doctest::Approx(400));
        CHECK(surface.size().height == doctest::Approx(300));
        CHECK(surface.editorSize().width == doctest::Approx(800));
        CHECK(surface.scale() == doctest::Approx(4));
        CHECK(surface.isVisible());
        CHECK(surface.isFocused());
        CHECK(surface.canRequestEditorSize());
        REQUIRE(window.placements.size() == 1);
        CHECK(window.placements[0].zoom == doctest::Approx(2));
        CHECK(window.scaledOnGpu == std::vector<bool> { false });
        CHECK_FALSE(editor.gpu());
        CHECK(target.presents > 0);

        const int presents = target.presents;
        editor.frame();
        // Nothing changed: nothing drawn.
        CHECK(target.presents == presents);
    }

    TEST_CASE("a size the UI asks for is held at once and asked of the editor once a frame")
    {
        Target target;
        Window window;
        editor::Editor editor(window, optionsFor(target));
        editor.frame();
        auto& surface = editor.runtime().surface();
        const auto asked = surface.requestEditorSize({ 1200, 700 });
        REQUIRE(asked);
        CHECK(asked.value_or(ui::Size {}).width == doctest::Approx(1000));
        (void)surface.requestEditorSize({ 900, 700 });
        CHECK(window.requests.empty());
        editor.frame();
        REQUIRE(window.requests.size() == 1);
        CHECK(window.requests[0].width == doctest::Approx(900));
        editor.frame();
        CHECK(window.requests.size() == 1);
    }

    TEST_CASE("the cursor is set when it changes, and input reaches the layout")
    {
        Target target;
        Window window;
        editor::Editor editor(window, optionsFor(target));
        auto& surface = editor.runtime().surface();
        // A 100×100 node at (100, 100) of the layout: (200, 200) to
        // (400, 400) in the editor, at a zoom of 2.
        const auto node = surface.createNode(ui::NodeType::View);
        ui::Style style;
        style.position = ui::Position::Absolute;
        style.inset.left = ui::Length::points(100);
        style.inset.top = ui::Length::points(100);
        style.width = ui::Length::points(100);
        style.height = ui::Length::points(100);
        style.cursor = ui::Cursor::Pointer;
        surface.setStyle(node, style);
        surface.insertChild(surface.root().id(), node);

        editor.frame();
        REQUIRE(window.cursors.size() == 1);
        const auto first = window.cursors[0];
        CHECK(first != ui::Cursor::Pointer);
        editor.frame();
        CHECK(window.cursors.size() == 1);

        // (250, 250) in the editor is (125, 125) in the layout: over the node.
        editor.pointer({ .phase = ui::PointerInput::Phase::Move, .position = { 250, 250 } });
        REQUIRE(window.cursors.size() == 2);
        CHECK(window.cursors[1] == ui::Cursor::Pointer);
        // (150, 150) is (75, 75): outside it.
        editor.pointer({ .phase = ui::PointerInput::Phase::Move, .position = { 150, 150 } });
        REQUIRE(window.cursors.size() == 3);
        CHECK(window.cursors[2] == first);

        editor.pointer({ .phase = ui::PointerInput::Phase::Down, .position = { 150, 150 }, .buttons = 1 });
        CHECK(window.presses == 1);
    }

    TEST_CASE("without native input, the focus is the editor's")
    {
        Target target;
        Window window;
        window.current.focused = false;
        editor::Editor editor(window, optionsFor(target, false));
        editor.frame();
        CHECK_FALSE(editor.focused());
        CHECK_FALSE(editor.runtime().surface().isFocused());
        CHECK(editor.inputDescriptor() == -1);
        CHECK(editor.nativeInput() == nullptr);
    }

    TEST_CASE("the Rust controller is told of the editor before the UI starts, and after all of it is gone")
    {
        Target target;
        Window window;
        Controller controller;
        {
            auto options = optionsFor(target, controller);
            options.runtime.installModules = [&](js::Context&) { controller.order.emplace_back("ui"); };
            editor::Editor editor(window, std::move(options));
            REQUIRE(controller.told.size() == 1);
            const auto& opened = controller.told[0].state;
            CHECK(opened.width == 800);
            CHECK(opened.height == 600);
            CHECK(opened.viewWidth == doctest::Approx(400));
            CHECK(opened.viewHeight == doctest::Approx(300));
            CHECK(opened.viewScale == doctest::Approx(4));
            CHECK(opened.safeWidth == doctest::Approx(400));
            CHECK(opened.resizable == 1);
            CHECK(opened.visible == 1);
            CHECK(opened.focused == 1);
            // As it was: nothing to tell.
            editor.frame();
            editor.frame();
            CHECK(controller.told.size() == 1);
            window.current.focused = false;
            editor.frame();
            window.current.visible = false;
            editor.frame();
            // The host, or the user, resized it.
            window.current.size = { 1000, 750 };
            editor.resized();
            editor.frame();
            REQUIRE(controller.told.size() == 4);
            CHECK(controller.told[1].state.focused == 0);
            CHECK(controller.told[2].state.visible == 0);
            CHECK(controller.told[3].state.width == 1000);
            CHECK(controller.told[3].state.viewScale == doctest::Approx(5));
        }
        CHECK(controller.order
              == std::vector<std::string> { "opened", "ui", "changed", "changed", "changed", "closed" });
    }

    TEST_CASE("the Rust controller's size request is asked of the platform once, and told as it turned out")
    {
        Target target;
        Window window;
        Controller controller;
        std::int32_t answer = -1;
        controller.onEditor = [&](const Controller::Told& told)
        {
            if (told.event == SOUNDOR_EDITOR_OPENED)
                answer = controller.request(told.id, 1200, 700);
        };
        editor::Editor editor(window, optionsFor(target, controller));
        CHECK(answer == SOUNDOR_EDITOR_REQUEST_OK);
        CHECK(window.requests.empty());
        // The host resizes it at once, to another size than asked.
        window.onRequest = [&](ui::Size)
        {
            window.current.size = { 960, 720 };
            editor.resized();
        };
        editor.frame();
        REQUIRE(window.requests.size() == 1);
        // Held as the UI's requests are.
        CHECK(window.requests[0].width == doctest::Approx(1000));
        REQUIRE(controller.told.size() == 2);
        CHECK(controller.told[1].state.width == 960);
        editor.frame();
        CHECK(window.requests.size() == 1);
        CHECK(controller.told.size() == 2);

        // Refused by the host: nothing changes, so nothing is told.
        window.onRequest = {};
        CHECK(controller.request(1, 500, 400) == SOUNDOR_EDITOR_REQUEST_OK);
        editor.frame();
        CHECK(window.requests.size() == 2);
        CHECK(controller.told.size() == 2);

        // The last one asked for wins, the UI's or the controller's.
        CHECK(controller.request(1, 500, 400) == SOUNDOR_EDITOR_REQUEST_OK);
        (void)editor.runtime().surface().requestEditorSize({ 700, 500 });
        editor.frame();
        REQUIRE(window.requests.size() == 3);
        CHECK(window.requests[2].width == doctest::Approx(700));
    }

    TEST_CASE("the Rust controller cannot resize a fixed editor, or a closed one")
    {
        Target target;
        Window window;
        Controller controller;
        {
            auto options = optionsFor(target, controller);
            options.canRequestSize = false;
            const editor::Editor editor(window, std::move(options));
            CHECK(controller.told[0].state.resizable == 0);
            CHECK(controller.request(1, 500, 400) == SOUNDOR_EDITOR_REQUEST_NOT_RESIZABLE);
        }
        CHECK(controller.request(1, 500, 400) == SOUNDOR_EDITOR_REQUEST_CLOSED);
        CHECK(controller.request(9, 500, 400) == SOUNDOR_EDITOR_REQUEST_CLOSED);
    }

    TEST_CASE("the Rust controller is told of every editor once, whatever becomes of its JavaScript")
    {
        Target target;
        Window window;
        Controller controller;
        for (int i = 0; i < 3; ++i)
        {
            auto options = optionsFor(target, controller);
            // No such module: the UI does not start.
            options.runtime.resources = std::make_shared<platform::DirectoryResources>("/nonexistent");
            options.runtime.entry = "/bundle.js";
            editor::Editor editor(window, std::move(options));
            CHECK_FALSE(editor.runtime().entryResult());
        }
        REQUIRE(controller.told.size() == 6);
        for (std::size_t i = 0; i < 6; ++i)
        {
            CHECK(controller.told[i].id == i / 2 + 1);
            CHECK(controller.told[i].event == (i % 2 == 0 ? SOUNDOR_EDITOR_OPENED : SOUNDOR_EDITOR_CLOSED));
        }
        // An editor the platform cannot start closes too.
        auto options = optionsFor(target, controller);
        options.runtime.installModules = [](js::Context&) { throw std::runtime_error("no"); };
        CHECK_THROWS(editor::Editor(window, std::move(options)));
        REQUIRE(controller.told.size() == 8);
        CHECK(controller.told[7].event == SOUNDOR_EDITOR_CLOSED);
    }

    TEST_CASE("an editor that outlives its Rust controller tells nobody")
    {
        Target target;
        Window window;
        Controller controller;
        {
            editor::Editor editor(window, optionsFor(target, controller));
            controller.hosted->shutdown();
            window.current.size = { 1000, 750 };
            editor.frame();
        }
        CHECK(controller.told.size() == 1);
    }

    TEST_CASE("a size asked for while soundor dev reloads the UI waits for it")
    {
        Target target;
        Window window;
        Controller controller;
        auto options = optionsFor(target, controller);
        const auto directory =
            std::filesystem::temp_directory_path()
            / ("soundor-editor-tests-" + std::to_string(std::chrono::steady_clock::now().time_since_epoch().count()));
        std::filesystem::create_directories(directory);
        options.bundleDirectory = directory;
        int starts = 0;
        options.runtime.installModules = [&](js::Context&)
        {
            if (++starts == 2)
                CHECK(controller.request(1, 500, 400) == SOUNDOR_EDITOR_REQUEST_OK);
        };
        editor::Editor editor(window, std::move(options));
        editor.frame();
        CHECK(starts == 1);
        // Another build, found by the session's next look at the directory.
        std::ofstream(directory / "build-id") << "2";
        for (int i = 0; i < 200 && starts == 1; ++i)
        {
            std::this_thread::sleep_for(std::chrono::milliseconds(10));
            editor.frame();
        }
        REQUIRE(starts == 2);
        editor.frame();
        REQUIRE(window.requests.size() == 1);
        CHECK(window.requests[0].width == doctest::Approx(500));
        // The same editor: reloading the UI is not closing it.
        CHECK(controller.told.size() == 1);
        std::filesystem::remove_all(directory);
    }
}
