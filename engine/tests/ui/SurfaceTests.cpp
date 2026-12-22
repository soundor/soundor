#include <soundor/ui/Surface.h>
#include <soundor/ui/Text.h>

#include <doctest/doctest.h>

#include <algorithm>
#include <array>
#include <cmath>
#include <iterator>
#include <optional>
#include <stdexcept>
#include <string>
#include <utility>
#include <vector>

using namespace soundor::ui;

namespace
{
    // `style`, scrolling both ways: what makes a view a scroll view.
    Style scrolling(Style style)
    {
        style.overflowX = style.overflowY = Overflow::Scroll;
        return style;
    }

    // A 100 by 100 scroll view of 400 down, at the top left, with the mouse.
    struct ScrollbarFixture
    {
        ScrollbarFixture()
        {
            surface.setSize({ 200, 200 });
            surface.setStyle(scroller, scrolling(sized(100, 100)));
            surface.insertChild(surface.root().id(), scroller);
            surface.setStyle(content, sized(100, 400));
            surface.insertChild(scroller, content);
        }

        static Style sized(float width, float height)
        {
            Style style;
            style.width = Length::points(width);
            style.height = Length::points(height);
            style.flexShrink = 0;
            return style;
        }

        bool mouse(PointerInput::Phase phase, float x, float y, int button = -1, unsigned buttons = 0)
        {
            PointerInput input;
            input.phase = phase;
            input.position = { x, y };
            input.button = button;
            input.buttons = buttons;
            return surface.pointer(input);
        }
        void hover(float x, float y) { mouse(PointerInput::Phase::Move, x, y); }
        bool press(float x, float y) { return mouse(PointerInput::Phase::Down, x, y, 0, 1); }
        void drag(float x, float y) { mouse(PointerInput::Phase::Move, x, y, -1, 1); }
        void release(float x, float y) { mouse(PointerInput::Phase::Up, x, y, 0, 0); }

        [[nodiscard]] const Node& node() { return *surface.find(scroller); }

        Surface surface;
        NodeId scroller = surface.createNode(NodeType::View);
        NodeId content = surface.createNode(NodeType::View);
    };

    Style sized(float width, float height)
    {
        Style style;
        style.width = Length::points(width);
        style.height = Length::points(height);
        return style;
    }

    // Records every routed event as "<type>@<target>".
    struct Recorder
    {
        explicit Recorder(Surface& surface)
        {
            surface.setEventSink(
                [this](const Event& event)
                {
                    static constexpr const char* names[] = { "down",
                                                             "move",
                                                             "up",
                                                             "cancel",
                                                             "enter",
                                                             "leave",
                                                             "click",
                                                             "wheel",
                                                             "keydown",
                                                             "keyup",
                                                             "input",
                                                             "focus",
                                                             "blur",
                                                             "scroll",
                                                             "contextmenu",
                                                             "accessibilityaction",
                                                             "focusvisiblechange",
                                                             "dblclick",
                                                             "longpress" };
                    static_assert(std::size(names) == static_cast<std::size_t>(Event::Type::LongPress) + 1,
                                  "a name for every event type");
                    events.push_back(std::string(names[static_cast<int>(event.type)]) + "@"
                                     + std::to_string(event.target));
                    last = event;
                    return prevent == event.type;
                });
        }

        std::vector<std::string> take() { return std::exchange(events, {}); }

        std::vector<std::string> events;
        Event last;
        std::optional<Event::Type> prevent;
    };

    PointerInput pointer(PointerInput::Phase phase, float x, float y, unsigned buttons = 0, int button = -1)
    {
        PointerInput input;
        input.phase = phase;
        input.position = { x, y };
        input.buttons = buttons;
        input.button = button;
        return input;
    }

    PointerInput down(float x, float y)
    {
        return pointer(PointerInput::Phase::Down, x, y, 1, 0);
    }
    PointerInput move(float x, float y, unsigned buttons = 0)
    {
        return pointer(PointerInput::Phase::Move, x, y, buttons);
    }
    PointerInput up(float x, float y)
    {
        return pointer(PointerInput::Phase::Up, x, y, 0, 0);
    }

    KeyInput key(std::string name, Modifiers modifiers = 0)
    {
        return KeyInput { .down = true, .key = std::move(name), .repeat = false, .modifiers = modifiers };
    }

    // root (200×100, row) → a (100×100), b (100×100) with b → inner (50×50).
    struct Row
    {
        Row()
        {
            surface.setSize({ 200, 100 });
            Style row;
            row.flexDirection = FlexDirection::Row;
            surface.setStyle(root, row);
            surface.setStyle(a, sized(100, 100));
            surface.setStyle(b, sized(100, 100));
            surface.setStyle(inner, sized(50, 50));
            surface.insertChild(root, a);
            surface.insertChild(root, b);
            surface.insertChild(b, inner);
        }

        Surface surface;
        NodeId root = surface.root().id();
        NodeId a = surface.createNode(NodeType::View);
        NodeId b = surface.createNode(NodeType::View);
        NodeId inner = surface.createNode(NodeType::View);
    };

    std::string at(NodeId id, const char* type)
    {
        return std::string(type) + "@" + std::to_string(id);
    }
} // namespace

TEST_SUITE("ui::Surface layout")
{
    TEST_CASE("lays out flexbox and reports frames and absolute bounds")
    {
        Row f;
        f.surface.layout();
        CHECK(f.surface.find(f.b)->frame().x == 100);
        const Rect inner = f.surface.bounds(f.inner);
        CHECK(inner.x == 100);
        CHECK(inner.y == 0);
        CHECK(inner.width == 50);

        Style centered = sized(100, 100);
        centered.justifyContent = Justify::Center;
        centered.alignItems = Align::Center;
        f.surface.setStyle(f.b, centered);
        CHECK(f.surface.bounds(f.inner).x == 125);
        CHECK(f.surface.bounds(f.inner).y == 25);
    }

    TEST_CASE("an unchanged style does nothing; one that only looks different is drawn, not laid out")
    {
        Row f;
        f.surface.layout();
        (void)f.surface.takeChanges();
        const SurfaceStatistics before = f.surface.statistics();

        f.surface.setStyle(f.a, sized(100, 100)); // what it has
        CHECK_FALSE(f.surface.takeChanges());
        CHECK(f.surface.statistics().invalidations == before.invalidations);

        Style faded = sized(100, 100);
        faded.opacity = 0.5;
        faded.backgroundColor = Color { 255, 0, 0, 255 };
        faded.borderRadius = Corners { 4, 4, 4, 4 };
        f.surface.setStyle(f.a, faded);
        CHECK(f.surface.takeChanges());
        CHECK(f.surface.statistics().invalidations > before.invalidations);
        f.surface.layout();
        CHECK(f.surface.statistics().layoutPasses == before.layoutPasses);

        // The cursor is neither drawn nor laid out.
        const SurfaceStatistics drawn = f.surface.statistics();
        faded.cursor = Cursor::Pointer;
        f.surface.setStyle(f.a, faded);
        CHECK(f.surface.find(f.a)->style().cursor == Cursor::Pointer);
        CHECK_FALSE(f.surface.takeChanges());
        CHECK(f.surface.statistics().invalidations == drawn.invalidations);

        f.surface.setStyle(f.a, sized(120, 100));
        f.surface.layout();
        CHECK(f.surface.statistics().layoutPasses == before.layoutPasses + 1);
        CHECK(f.surface.find(f.b)->frame().x == 120);
    }

    TEST_CASE("text is measured again when its font changes, not its color")
    {
        Surface surface;
        surface.setSize({ 300, 100 });
        const NodeId text = surface.createNode(NodeType::Text);
        surface.setText(text, "Hello");
        surface.insertChild(surface.root().id(), text);
        surface.layout();
        const auto passes = surface.statistics().layoutPasses;
        const float height = surface.bounds(text).height;

        Style colored;
        colored.text.color = Color { 255, 0, 0, 255 };
        surface.setStyle(text, colored);
        surface.layout();
        CHECK(surface.statistics().layoutPasses == passes);

        Style larger = colored;
        larger.text.fontSize = 28;
        surface.setStyle(text, larger);
        surface.layout();
        CHECK(surface.statistics().layoutPasses == passes + 1);
        CHECK(surface.bounds(text).height > height);
    }

    TEST_CASE("the root fills the view and follows its size")
    {
        Surface surface;
        const NodeId child = surface.createNode(NodeType::View);
        Style grow;
        grow.flexGrow = 1;
        surface.setStyle(child, grow);
        surface.insertChild(surface.root().id(), child);
        surface.setSize({ 300, 120 });
        CHECK(surface.bounds(child).height == 120);
        surface.setSize({ 300, 80 });
        CHECK(surface.bounds(child).height == 80);
        CHECK(surface.bounds(child).width == 300);
    }

    TEST_CASE("percentages, padding, margins, gaps and absolute positioning")
    {
        Surface surface;
        surface.setSize({ 200, 200 });
        Style rootStyle;
        rootStyle.padding = { Length::points(10), Length::points(10), Length::points(10), Length::points(10) };
        rootStyle.rowGap = 5;
        surface.setStyle(surface.root().id(), rootStyle);

        const NodeId half = surface.createNode(NodeType::View);
        Style halfStyle;
        halfStyle.width = Length::percent(50);
        halfStyle.height = Length::points(20);
        surface.setStyle(half, halfStyle);
        const NodeId next = surface.createNode(NodeType::View);
        surface.setStyle(next, sized(10, 10));
        const NodeId overlay = surface.createNode(NodeType::View);
        Style overlayStyle = sized(30, 30);
        overlayStyle.position = Position::Absolute;
        overlayStyle.inset.right = Length::points(0);
        overlayStyle.inset.bottom = Length::points(0);
        surface.setStyle(overlay, overlayStyle);
        for (const NodeId id : { half, next, overlay })
            surface.insertChild(surface.root().id(), id);

        CHECK(surface.bounds(half).x == 10);
        CHECK(surface.bounds(half).width == 90); // 50% of the 180 content width
        CHECK(surface.bounds(next).y == 35);     // 10 + 20 + gap 5
        CHECK(surface.bounds(overlay).x == 170);
        CHECK(surface.bounds(overlay).y == 170);
    }

    TEST_CASE("display none takes a node out of layout")
    {
        Row f;
        Style hidden = sized(100, 100);
        hidden.display = Display::None;
        f.surface.setStyle(f.a, hidden);
        CHECK(f.surface.bounds(f.b).x == 0);
    }

    // These two lay out as a browser does (the web runtime's results).
    TEST_CASE("a parent sized by its content counts a child's size after minimum and maximum")
    {
        Surface surface;
        surface.setSize({ 200, 200 });
        const NodeId parent = surface.createNode(NodeType::View);
        const NodeId capped = surface.createNode(NodeType::View);
        Style cappedStyle = sized(90, 90);
        cappedStyle.maxHeight = Length::points(40);
        surface.setStyle(capped, cappedStyle);
        const NodeId raised = surface.createNode(NodeType::View);
        Style raisedStyle = sized(10, 10);
        raisedStyle.minHeight = Length::points(25);
        surface.setStyle(raised, raisedStyle);
        surface.insertChild(surface.root().id(), parent);
        surface.insertChild(parent, capped);
        surface.insertChild(parent, raised);

        CHECK(surface.bounds(capped).height == 40);
        CHECK(surface.bounds(raised).height == 25);
        // Not 90 + 10: Yoga counted the sizes before the clamp in a parent
        // stretched across.
        CHECK(surface.bounds(parent).height == 65);
    }

    TEST_CASE("a box with no room still measures its content")
    {
        // A button (padding 8 around a 17-tall label) in a container
        // squeezed to 0: its content still counts, as with a pixel of room.
        Surface surface;
        surface.setSize({ 200, 200 });
        for (const float room : { 0.0F, 1.0F })
        {
            const NodeId container = surface.createNode(NodeType::View);
            Style containerStyle;
            containerStyle.height = Length::points(room);
            surface.setStyle(container, containerStyle);
            const NodeId button = surface.createNode(NodeType::View);
            Style buttonStyle;
            buttonStyle.padding = { Length::points(8), Length::points(8), Length::points(8), Length::points(8) };
            surface.setStyle(button, buttonStyle);
            const NodeId label = surface.createNode(NodeType::View);
            surface.setStyle(label, sized(80, 17));
            surface.insertChild(surface.root().id(), container);
            surface.insertChild(container, button);
            surface.insertChild(button, label);

            CAPTURE(room);
            CHECK(surface.bounds(button).height == 33);
            CHECK(surface.bounds(label).y - surface.bounds(button).y == 8);
            surface.removeChild(surface.root().id(), container);
        }
    }

    TEST_CASE("text nodes are measured, wrap, and remeasure when their text changes")
    {
        Surface surface;
        surface.setSize({ 1000, 1000 });
        const NodeId column = surface.createNode(NodeType::View);
        Style columnStyle;
        columnStyle.alignItems = Align::FlexStart;
        columnStyle.width = Length::points(100);
        surface.setStyle(column, columnStyle);
        surface.insertChild(surface.root().id(), column);
        const NodeId text = surface.createNode(NodeType::Text);
        Style textStyle;
        textStyle.text.fontSize = 20; // 11 per character, 24 per line
        surface.setStyle(text, textStyle);
        surface.setText(text, "hello");
        surface.insertChild(column, text);

        CHECK(surface.bounds(text).width == 55);
        CHECK(surface.bounds(text).height == 24);

        surface.setText(text, "the quick brown fox jumps over the lazy dog");
        CHECK(surface.bounds(text).width <= 100);
        CHECK(surface.bounds(text).height == 120); // five lines of at most 9 characters

        textStyle.text.numberOfLines = 2;
        surface.setStyle(text, textStyle);
        CHECK(surface.bounds(text).height == 48);
    }

    TEST_CASE("the approximate engine counts code points and honours line breaks")
    {
        auto engine = approximateTextEngine();
        TextStyle style;
        style.fontSize = 10;
        CHECK(engine->advance("ééé", style) == doctest::Approx(16.5));
        const TextLayout twoLines = engine->layout("ab\nabcd", style, 1e9f);
        CHECK(twoLines.size.width == doctest::Approx(22));
        CHECK(twoLines.size.height == doctest::Approx(24));
        REQUIRE(twoLines.lines.size() == 2);
        CHECK(twoLines.lines[1].begin == 3);
        CHECK(twoLines.lines[1].end == 7);
        CHECK(twoLines.lines[1].top == doctest::Approx(12));
    }

    TEST_CASE("text cut to its numberOfLines ends with an ellipsis that fits")
    {
        auto engine = approximateTextEngine();
        TextStyle style;
        style.fontSize = 20; // 11 per character, the ellipsis one
        style.ellipsizeMode = EllipsizeMode::Tail;
        // The lines shown, joined by '|'.
        const auto shown = [&](const std::string& text, int lines, float width)
        {
            style.numberOfLines = lines;
            std::string out;
            for (const TextLine& line : engine->layout(text, style, width).lines)
            {
                if (! out.empty())
                    out += '|';
                const std::string drawn = text.substr(line.begin, line.end - line.begin)
                                          + (line.ellipsis ? std::string(ellipsis) : std::string());
                CHECK(line.width == doctest::Approx(engine->advance(drawn, style)));
                out += drawn;
            }
            return out;
        };
        constexpr float unlimited = std::numeric_limits<float>::infinity();

        // One that fits is left alone, to the last character.
        CHECK(shown("Cathedral", 1, 99) == "Cathedral");
        // A word that cannot break, and words that can: cut at a character.
        CHECK(shown("Cathedral", 1, 98) == "Cathedr…");
        CHECK(shown("one two three", 1, 110) == "one two t…");
        // No space before the ellipsis.
        CHECK(shown("one two three", 1, 99) == "one two…");
        // The last line allowed; and a word too wide for an earlier one.
        CHECK(shown("one two three four", 2, 80) == "one two|three…");
        CHECK(shown("Cathedral two three", 2, 80) == "Cathed…|two th…");
        CHECK(shown("Cathedral", 3, 80) == "Cathed…");
        // Paragraphs left out, however wide the room; not blank ones.
        CHECK(shown("one\ntwo", 1, unlimited) == "one…");
        CHECK(shown("one\ntwo", 1, 33) == "on…");
        CHECK(shown("one\ntwo", 2, 33) == "one|two");
        CHECK(shown("one\n \n", 1, unlimited) == "one");
        // Never less than the ellipsis.
        CHECK(shown("one", 1, 5) == "…");
        CHECK(shown("", 1, 0).empty());

        // Without a number of lines, or asked to clip: as it always was.
        CHECK(shown("Cathedral", 0, 80) == "Cathedral");
        style.ellipsizeMode = EllipsizeMode::Clip;
        CHECK(shown("Cathedral", 1, 80) == "Cathedral");
        CHECK(shown("one two three", 1, 110) == "one two");
    }

    TEST_CASE("an ellipsis never splits a character")
    {
        auto engine = approximateTextEngine();
        TextStyle style;
        style.fontSize = 20; // 11 per code point
        style.numberOfLines = 1;
        style.ellipsizeMode = EllipsizeMode::Tail;
        const auto kept = [&](const std::string& text, int codePoints)
        { return text.substr(0, engine->layout(text, style, static_cast<float>(codePoints) * 11).lines.at(0).end); };
        // e and a combining acute accent.
        CHECK(kept("abe\u0301cdef", 4) == "ab");
        CHECK(kept("abe\u0301cdef", 5) == "abe\u0301");
        // A family joined by U+200D, and a hand with a skin tone.
        CHECK(kept("a\U0001F468\u200D\U0001F469bcdef", 4) == "a");
        CHECK(kept("a\U0001F44B\U0001F3FDbcdef", 3) == "a");
        // Flags are pairs: the second is not split, nor joined to the first.
        CHECK(kept("\U0001F1EB\U0001F1F7\U0001F1E9\U0001F1EAabc", 4) == "\U0001F1EB\U0001F1F7");
        CHECK(kept("ééééé", 3) == "éé");
    }

    TEST_CASE("a text node is as wide as its cut text")
    {
        Surface surface;
        surface.setSize({ 1000, 1000 });
        const NodeId column = surface.createNode(NodeType::View);
        Style columnStyle;
        columnStyle.alignItems = Align::FlexStart;
        columnStyle.width = Length::points(100);
        surface.setStyle(column, columnStyle);
        surface.insertChild(surface.root().id(), column);
        const NodeId text = surface.createNode(NodeType::Text);
        Style textStyle;
        textStyle.text.fontSize = 20; // 11 per character
        textStyle.text.numberOfLines = 1;
        textStyle.text.ellipsizeMode = EllipsizeMode::Tail;
        surface.setStyle(text, textStyle);
        surface.setText(text, "Cathedral_Shimmer");
        surface.insertChild(column, text);
        CHECK(surface.bounds(text).width == 99);
        // Laid out again in the width it took: the same cut.
        REQUIRE(surface.textLayout(text).lines.size() == 1);
        CHECK(surface.textLayout(text).lines[0].end == 8);
        CHECK(surface.textLayout(text).lines[0].ellipsis);

        columnStyle.width = Length::points(300);
        surface.setStyle(column, columnStyle);
        CHECK(surface.bounds(text).width == 187);
        CHECK_FALSE(surface.textLayout(text).lines[0].ellipsis);
    }

    TEST_CASE("wrapping keeps break spaces out of lines and maps points to offsets")
    {
        auto engine = approximateTextEngine();
        TextStyle style;
        style.fontSize = 20; // 11 per character
        const std::string text = "one two  three";
        const TextLayout layout = engine->layout(text, style, 80);
        REQUIRE(layout.lines.size() == 2);
        CHECK(text.substr(layout.lines[0].begin, layout.lines[0].end - layout.lines[0].begin) == "one two");
        CHECK(text.substr(layout.lines[1].begin, layout.lines[1].end - layout.lines[1].begin) == "three");
        CHECK(offsetAt(*engine, text, layout.lines[0], style, 0) == 0);
        CHECK(offsetAt(*engine, text, layout.lines[0], style, 17) == 2); // nearer the boundary after "on"
        CHECK(offsetAt(*engine, text, layout.lines[1], style, 1000) == text.size());
    }
}

namespace
{
    // A wrapper moved by `offset` (logical pixels), so what it holds lands
    // anywhere against the device-pixel grid; its child is `box`.
    struct Offset
    {
        Offset(float scale, float offset, const Style& boxStyle)
        {
            surface.setSize({ 200, 200 });
            surface.setScale(scale);
            Style style;
            style.alignItems = Align::FlexStart;
            style.padding = { Length::points(offset), Length::points(0), Length::points(0), Length::points(offset) };
            surface.setStyle(wrapper, style);
            surface.insertChild(surface.root().id(), wrapper);
            surface.setStyle(box, boxStyle);
            surface.insertChild(wrapper, box);
        }

        NodeId add(NodeType type, const Style& style)
        {
            const NodeId id = surface.createNode(type);
            surface.setStyle(id, style);
            surface.insertChild(box, id);
            return id;
        }

        // Where a node's box's centre is in the view, in device pixels.
        Point centre(NodeId id)
        {
            const Rect at = surface.bounds(id);
            return { (at.x + (at.width / 2)) * surface.scale(), (at.y + (at.height / 2)) * surface.scale() };
        }

        Surface surface;
        NodeId wrapper = surface.createNode(NodeType::View);
        NodeId box = surface.createNode(NodeType::View);
    };

    Style centring(float size)
    {
        Style style = sized(size, size);
        style.alignItems = Align::Center;
        style.justifyContent = Justify::Center;
        return style;
    }

    Style absolute(float size)
    {
        Style style = sized(size, size);
        style.position = Position::Absolute;
        return style;
    }

    bool onGrid(float value, float scale)
    {
        const float device = value * scale;
        return std::abs(device - std::round(device)) < 1e-3F;
    }

    constexpr std::array fractionalScales { 1.25F, 1.5F, 1.75F };

    // 0 to 0.95 logical pixels, by 0.05.
    constexpr std::array<float, 20> offsets()
    {
        std::array<float, 20> all {};
        for (std::size_t i = 0; i < all.size(); ++i)
            all[i] = static_cast<float>(i) * 0.05F;
        return all;
    }
} // namespace

TEST_SUITE("ui::Surface pixel grid")
{
    TEST_CASE("boxes centred in one parent share its centre exactly at a fractional scale")
    {
        for (const float scale : fractionalScales)
            for (const float offset : offsets())
            {
                CAPTURE(scale);
                CAPTURE(offset);
                // A ring centred over a disc (issue 405): 26 is 32.5 device
                // pixels at 1.25, and 26 and 20 differ by an odd number of
                // them at 1.5; each is sized to fit the box's centre.
                Offset f(scale, offset, centring(30));
                const NodeId ring = f.add(NodeType::View, absolute(26));
                const NodeId disc = f.add(NodeType::View, sized(20, 20));
                Style label;
                label.position = Position::Absolute;
                label.text.fontSize = 10;
                const NodeId text = f.add(NodeType::Text, label);
                f.surface.setText(text, "Gain");
                for (const NodeId id : { ring, text })
                {
                    CHECK(f.centre(id).x == doctest::Approx(f.centre(disc).x));
                    CHECK(f.centre(id).y == doctest::Approx(f.centre(disc).y));
                }
                // The box's own rounding depends on its place: within half a
                // device pixel of its centre.
                CHECK(std::abs(f.centre(disc).x - f.centre(f.box).x) <= 0.5F + 1e-3F);
                // A size is off by at most a device pixel.
                CHECK(std::abs((f.surface.bounds(ring).width - 26) * scale) <= 1 + 1e-3F);
                CHECK(std::abs((f.surface.bounds(disc).width - 20) * scale) <= 1 + 1e-3F);
            }
    }

    TEST_CASE("a centred box has the same size wherever its parent lands")
    {
        for (const float scale : fractionalScales)
        {
            CAPTURE(scale);
            // The sizes at the first offset, which every other must have.
            Rect ring0;
            Rect disc0;
            bool first = true;
            for (const float offset : offsets())
            {
                CAPTURE(offset);
                Offset f(scale, offset, centring(30));
                const Rect ring = f.surface.bounds(f.add(NodeType::View, absolute(26)));
                const Rect disc = f.surface.bounds(f.add(NodeType::View, sized(20, 20)));
                if (first)
                {
                    ring0 = ring;
                    disc0 = disc;
                    first = false;
                }
                CHECK(ring.width == doctest::Approx(ring0.width));
                CHECK(ring.height == doctest::Approx(ring0.height));
                CHECK(disc.width == doctest::Approx(disc0.width));
                CHECK(disc.height == doctest::Approx(disc0.height));
            }
        }
    }

    TEST_CASE("what is drawn from its own pixels keeps a whole size, and what is centred with it follows")
    {
        for (const float scale : { 1.0F, 1.25F, 1.5F, 2.0F })
            for (const float offset : offsets())
            {
                CAPTURE(scale);
                CAPTURE(offset);
                // A 16 px icon in a 25 px button, with a highlight behind it.
                Offset f(scale, offset, centring(25));
                const NodeId highlight = f.add(NodeType::View, absolute(20));
                const NodeId icon = f.add(NodeType::Image, sized(16, 16));
                const float iconPixels = 16 * scale;
                if (std::abs(iconPixels - std::round(iconPixels)) < 1e-3F)
                {
                    CHECK(f.surface.bounds(icon).width == doctest::Approx(16));
                    CHECK(f.surface.bounds(icon).height == doctest::Approx(16));
                }
                CHECK(f.centre(highlight).x == doctest::Approx(f.centre(icon).x));
                CHECK(f.centre(highlight).y == doctest::Approx(f.centre(icon).y));
                // Within half a device pixel of the button's centre.
                CHECK(std::abs(f.centre(icon).x - f.centre(f.box).x) <= 0.5F + 1e-3F);
            }
    }

    TEST_CASE("boxes side by side still meet when one of them is centred")
    {
        for (const float scale : fractionalScales)
            for (const float offset : offsets())
            {
                CAPTURE(scale);
                CAPTURE(offset);
                Style row = sized(31, 10);
                row.flexDirection = FlexDirection::Row;
                Offset f(scale, offset, row);
                const NodeId a = f.add(NodeType::View, sized(10.3F, 10));
                const NodeId b = f.add(NodeType::View, sized(10.4F, 10)); // centred: 10.3 + 10.4 / 2 = 15.5
                const NodeId c = f.add(NodeType::View, sized(10.3F, 10));
                const Rect left = f.surface.bounds(a);
                const Rect middle = f.surface.bounds(b);
                const Rect right = f.surface.bounds(c);
                CHECK(left.x + left.width == doctest::Approx(middle.x));
                CHECK(middle.x + middle.width == doctest::Approx(right.x));
            }
    }

    TEST_CASE("nodes with the same style land on the same pixels, whatever their type")
    {
        for (const float scale : fractionalScales)
            for (const float offset : offsets())
            {
                CAPTURE(scale);
                CAPTURE(offset);
                Offset f(scale, offset, sized(30, 30));
                Style style = absolute(40);
                style.inset.left = style.inset.top = Length::points(-5);
                const NodeId view = f.add(NodeType::View, style);
                for (const NodeType type : { NodeType::Svg, NodeType::Canvas, NodeType::Image })
                {
                    const NodeId other = f.add(type, style);
                    CHECK(f.surface.bounds(other).x == f.surface.bounds(view).x);
                    CHECK(f.surface.bounds(other).y == f.surface.bounds(view).y);
                    CHECK(f.surface.bounds(other).width == f.surface.bounds(view).width);
                }
            }
    }

    TEST_CASE("every edge is on the grid where it is in the view, and text is never narrower than measured")
    {
        for (const float scale : fractionalScales)
            for (const float offset : offsets())
            {
                CAPTURE(scale);
                CAPTURE(offset);
                Offset f(scale, offset, centring(100));
                const NodeId view = f.add(NodeType::View, sized(33.3F, 17.7F));
                Style textStyle;
                textStyle.text.fontSize = 13.3F;
                const NodeId text = f.add(NodeType::Text, textStyle);
                f.surface.setText(text, "Cutoff");
                const Size measured = approximateTextEngine()->layout("Cutoff", textStyle.text, 1000).size;
                for (const NodeId id : { f.box, view, text })
                {
                    const Rect at = f.surface.bounds(id);
                    CHECK(onGrid(at.x, scale));
                    CHECK(onGrid(at.y, scale));
                    CHECK(onGrid(at.x + at.width, scale));
                    CHECK(onGrid(at.y + at.height, scale));
                }
                CHECK(f.surface.bounds(text).width >= measured.width);
                CHECK(f.surface.bounds(text).height >= measured.height);
            }
    }

    TEST_CASE("a new scale rounds the frames again without laying out again")
    {
        Offset f(1, 0.4F, sized(30, 30));
        const NodeId child = f.add(NodeType::View, sized(10.4F, 10));
        CHECK(f.surface.bounds(f.box).x == 0);
        CHECK(f.surface.bounds(child).width == 11);
        const auto passes = f.surface.statistics().layoutPasses;
        f.surface.setScale(1.25F); // the box at 0.5 device pixels: up, to 1
        CHECK(f.surface.bounds(f.box).x == doctest::Approx(0.8F));
        CHECK(f.surface.bounds(child).width == doctest::Approx(10.4F));
        CHECK(f.surface.statistics().layoutPasses == passes);
    }

    TEST_CASE("border and outline widths are whole device pixels, as CSS snaps them")
    {
        // What Chromium computes at each device scale (getComputedStyle()).
        struct Case
        {
            float width, scale, devicePixels;
        };
        constexpr std::array cases {
            Case { 0.1F, 1, 1 },     Case { 1.5F, 1, 1 },       Case { 2.5F, 1, 2 },
            Case { 1, 1.25F, 1 },    Case { 1.5F, 1.25F, 1 },   Case { 1.6F, 1.25F, 2 },
            Case { 0.8F, 1.25F, 1 }, Case { 2.4F, 1.25F, 3 },   Case { 3, 1.25F, 3 },
            Case { 1, 1.375F, 1 },   Case { 1.5F, 1.375F, 2 },  Case { 1.4545454F, 1.375F, 2 },
            Case { 3, 1.375F, 4 },   Case { 0.5F, 1.5F, 1 },    Case { 1.3333333F, 1.5F, 2 },
            Case { 2, 1.5F, 3 },     Case { -0.1F, 1.25F, -1 }, Case { -2, 1.5F, -3 },
            Case { 0, 1.25F, 0 },
        };
        for (const Case& c : cases)
        {
            CAPTURE(c.width);
            CAPTURE(c.scale);
            CHECK(snapBorderWidth(c.width, c.scale) * c.scale == doctest::Approx(c.devicePixels));
        }
    }

    TEST_CASE("a border is laid out and drawn as wide as it is snapped, and snapped again at a new scale")
    {
        Offset f(1.25F, 0, sized(40, 40));
        Style ringed = sized(20, 20);
        ringed.borderWidth = { 1, 1, 1, 1 };
        ringed.outlineWidth = 1.5F;
        ringed.outlineOffset = -1;
        const NodeId ring = f.add(NodeType::View, ringed);
        const NodeId inside = f.surface.createNode(NodeType::View);
        f.surface.setStyle(inside, sized(4, 4));
        f.surface.insertChild(ring, inside);
        f.surface.layout();
        const Node& node = *f.surface.find(ring);
        CHECK(node.style().borderWidth.left == doctest::Approx(0.8F));
        CHECK(node.style().outlineWidth == doctest::Approx(0.8F));
        CHECK(node.style().outlineOffset == doctest::Approx(-0.8F));
        CHECK(f.surface.find(inside)->frame().x == doctest::Approx(0.8F));

        f.surface.setScale(1.5F);
        f.surface.layout();
        CHECK(node.style().borderWidth.left == doctest::Approx(2.0F / 3));
        CHECK(node.style().outlineWidth == doctest::Approx(4.0F / 3));
        CHECK(f.surface.find(inside)->frame().x == doctest::Approx(2.0F / 3));

        f.surface.setScale(2);
        f.surface.layout();
        CHECK(node.style().borderWidth.left == 1);
        CHECK(node.style().outlineWidth == 1.5F);
        CHECK(f.surface.find(inside)->frame().x == 1);
    }
}

TEST_SUITE("ui::Surface tree")
{
    TEST_CASE("inserting before, moving and removing children")
    {
        Surface surface;
        const NodeId root = surface.root().id();
        const NodeId a = surface.createNode(NodeType::View);
        const NodeId b = surface.createNode(NodeType::View);
        const NodeId c = surface.createNode(NodeType::View);
        surface.insertChild(root, a);
        surface.insertChild(root, c);
        surface.insertChild(root, b, c);
        const auto ids = [&]
        {
            std::vector<NodeId> out;
            for (const Node* child : surface.root().children())
                out.push_back(child->id());
            return out;
        };
        CHECK(ids() == std::vector<NodeId> { a, b, c });

        surface.insertChild(root, a); // moves to the end
        CHECK(ids() == std::vector<NodeId> { b, c, a });
        surface.insertChild(b, c); // reparents
        CHECK(ids() == std::vector<NodeId> { b, a });
        CHECK(surface.find(c)->parent()->id() == b);
        CHECK(surface.isConnected(c));

        surface.removeChild(root, b);
        CHECK_FALSE(surface.isConnected(b));
        CHECK_FALSE(surface.isConnected(c));
        CHECK(surface.find(c)->parent()->id() == b);
    }

    TEST_CASE("misuse throws and leaves the tree unchanged")
    {
        Surface surface;
        const NodeId root = surface.root().id();
        const NodeId parent = surface.createNode(NodeType::View);
        const NodeId child = surface.createNode(NodeType::View);
        const NodeId text = surface.createNode(NodeType::Text);
        surface.insertChild(root, parent);
        surface.insertChild(parent, child);

        CHECK_THROWS_AS(surface.insertChild(child, parent), std::invalid_argument); // cycle
        CHECK_THROWS_AS(surface.insertChild(parent, parent), std::invalid_argument);
        CHECK_THROWS_AS(surface.insertChild(text, child), std::invalid_argument); // only views have children
        CHECK_THROWS_AS(surface.insertChild(parent, root), std::invalid_argument);
        CHECK_THROWS_AS(surface.insertChild(root, text, child), std::invalid_argument); // not a child of root
        CHECK_THROWS_AS(surface.removeChild(root, child), std::invalid_argument);
        CHECK_THROWS_AS(surface.setText(parent, "x"), std::invalid_argument);
        CHECK_THROWS_AS(surface.releaseNode(root), std::invalid_argument);
        CHECK_THROWS_AS(surface.insertChild(root, 999), std::invalid_argument);
        CHECK(surface.find(child)->parent()->id() == parent);
        CHECK(surface.root().children().size() == 1);
    }

    TEST_CASE("releasing a node detaches it and its children")
    {
        Row f;
        f.surface.releaseNode(f.b);
        CHECK(f.surface.find(f.b) == nullptr);
        CHECK(f.surface.find(f.inner)->parent() == nullptr);
        CHECK(f.surface.root().children().size() == 1);
        f.surface.layout(); // Yoga is consistent
        CHECK(f.surface.hitTest({ 150, 10 }) == f.root);
    }

    TEST_CASE("changes are reported once")
    {
        Surface surface;
        CHECK(surface.takeChanges());
        CHECK_FALSE(surface.takeChanges());
        surface.setSize({ 10, 10 });
        CHECK(surface.takeChanges());
        surface.setSize({ 10, 10 });
        CHECK_FALSE(surface.takeChanges());
        surface.insertChild(surface.root().id(), surface.createNode(NodeType::View));
        CHECK(surface.takeChanges());
    }
}

TEST_SUITE("ui::Surface hit testing")
{
    TEST_CASE("finds the topmost, deepest node")
    {
        Row f;
        CHECK(f.surface.hitTest({ 10, 10 }) == f.a);
        CHECK(f.surface.hitTest({ 110, 10 }) == f.inner);
        CHECK(f.surface.hitTest({ 110, 60 }) == f.b);
        CHECK(f.surface.hitTest({ 250, 10 }) == noNode);
    }

    TEST_CASE("later siblings are on top")
    {
        Surface surface;
        surface.setSize({ 100, 100 });
        const NodeId under = surface.createNode(NodeType::View);
        const NodeId over = surface.createNode(NodeType::View);
        Style fill = sized(100, 100);
        fill.position = Position::Absolute;
        surface.setStyle(under, fill);
        surface.setStyle(over, fill);
        surface.insertChild(surface.root().id(), under);
        surface.insertChild(surface.root().id(), over);
        CHECK(surface.hitTest({ 50, 50 }) == over);
    }

    TEST_CASE("zIndex stacks siblings for hit testing and leaves layout alone")
    {
        Surface surface;
        surface.setSize({ 300, 100 });
        const NodeId root = surface.root().id();
        Style row;
        row.flexDirection = FlexDirection::Row;
        surface.setStyle(root, row);
        // Three 100×100 boxes in a row, then each moved over the first.
        const NodeId first = surface.createNode(NodeType::View);
        const NodeId second = surface.createNode(NodeType::View);
        const NodeId third = surface.createNode(NodeType::View);
        for (const NodeId id : { first, second, third })
        {
            surface.setStyle(id, sized(100, 100));
            surface.insertChild(root, id);
        }
        Style raised = sized(100, 100);
        raised.zIndex = 1;
        surface.setStyle(second, raised);
        CHECK(surface.bounds(second).x == 100);
        CHECK(surface.root().children()[1]->id() == second);

        // Overlapping: the highest zIndex wins, then the later sibling.
        Style over = sized(100, 100);
        over.position = Position::Absolute;
        over.zIndex = 2;
        surface.setStyle(first, over);
        over.zIndex = 1;
        surface.setStyle(second, over);
        surface.setStyle(third, over);
        CHECK(surface.hitTest({ 50, 50 }) == first);
        over.zIndex = 2;
        surface.setStyle(third, over);
        CHECK(surface.hitTest({ 50, 50 }) == third);
        over.zIndex = -1;
        surface.setStyle(third, over);
        surface.setStyle(first, over);
        CHECK(surface.hitTest({ 50, 50 }) == second);
        CHECK(std::vector(surface.root().stackedChildren().begin(), surface.root().stackedChildren().end())
              == std::vector { surface.find(first), surface.find(third), surface.find(second) });

        // A child's zIndex counts among its siblings only.
        const NodeId child = surface.createNode(NodeType::View);
        Style top = sized(100, 100);
        top.zIndex = 1000;
        surface.setStyle(child, top);
        surface.insertChild(first, child);
        CHECK(surface.hitTest({ 50, 50 }) == second);
        // Removing restacks too.
        surface.removeChild(root, second);
        CHECK(surface.hitTest({ 50, 50 }) == third);
        surface.removeChild(root, third);
        CHECK(surface.hitTest({ 50, 50 }) == child);
    }

    TEST_CASE("the overlay is a second root, over the content and hit before it")
    {
        Surface surface;
        surface.setSize({ 200, 100 });
        const NodeId root = surface.root().id();
        const NodeId overlay = surface.overlay().id();
        Style padded;
        padded.padding = { Length::points(30), Length::points(30), Length::points(30), Length::points(30) };
        surface.setStyle(root, padded);
        const NodeId content = surface.createNode(NodeType::View);
        Style top = sized(100, 100);
        top.position = Position::Absolute;
        top.zIndex = 2147483647;
        surface.setStyle(content, top);
        surface.insertChild(root, content);
        const NodeId floating = surface.createNode(NodeType::View);
        surface.setStyle(floating, sized(50, 50));
        surface.insertChild(overlay, floating);

        // Laid out on its own, from the view's corner, and connected.
        CHECK(surface.isConnected(floating));
        CHECK(surface.bounds(floating).x == 0);
        CHECK(surface.bounds(floating).y == 0);
        CHECK(surface.find(overlay)->frame().width == 200);
        // Hit first whatever the content's zIndex; elsewhere, the content.
        CHECK(surface.hitTest({ 10, 10 }) == floating);
        CHECK(surface.hitTest({ 80, 80 }) == content);
        CHECK(surface.hitTest({ 150, 50 }) == root);
        // Still a root: not a child, never released.
        CHECK_THROWS_AS(surface.insertChild(content, overlay), std::invalid_argument);
        CHECK_THROWS_AS(surface.releaseNode(overlay), std::invalid_argument);
        // Its own pointerEvents never block the content.
        Style blocking;
        blocking.pointerEvents = PointerEvents::Auto;
        surface.setStyle(overlay, blocking);
        CHECK(surface.hitTest({ 80, 80 }) == content);
    }

    TEST_CASE("pointerEvents and overflow")
    {
        Row f;
        Style style = sized(100, 100);

        style.pointerEvents = PointerEvents::None;
        f.surface.setStyle(f.b, style);
        CHECK(f.surface.hitTest({ 110, 10 }) == f.root);

        style.pointerEvents = PointerEvents::BoxNone;
        f.surface.setStyle(f.b, style);
        CHECK(f.surface.hitTest({ 110, 10 }) == f.inner);
        CHECK(f.surface.hitTest({ 110, 60 }) == f.root);

        style.pointerEvents = PointerEvents::BoxOnly;
        f.surface.setStyle(f.b, style);
        CHECK(f.surface.hitTest({ 110, 10 }) == f.b);

        // A child sticking out of its parent is hit only while overflow is visible.
        Style wide = sized(300, 50);
        f.surface.setStyle(f.inner, wide);
        f.surface.setStyle(f.b, sized(100, 100));
        CHECK(f.surface.hitTest({ 190, 10 }) == f.inner);
        Style clipped = sized(100, 100);
        clipped.overflowX = clipped.overflowY = Overflow::Hidden;
        f.surface.setStyle(f.a, sized(100, 100));
        f.surface.setStyle(f.b, clipped);
        f.surface.setSize({ 400, 100 });
        CHECK(f.surface.hitTest({ 250, 10 }) == f.root);
    }
}

TEST_SUITE("ui::Surface input")
{
    TEST_CASE("Tab skips a node that is not a Tab stop, which a press or focus() still focuses")
    {
        Row f;
        f.surface.setFocusable(f.a, true);
        f.surface.setFocusable(f.b, true);
        f.surface.setFocusable(f.inner, true);
        f.surface.setTabStop(f.b, false);
        CHECK(f.surface.find(f.b)->focusable());
        CHECK_FALSE(f.surface.find(f.b)->tabStop());
        CHECK(f.surface.find(f.a)->tabStop());

        f.surface.key(key("Tab"));
        CHECK(f.surface.focused() == f.a);
        f.surface.key(key("Tab"));
        CHECK(f.surface.focused() == f.inner);
        f.surface.key(key("Tab", Modifier::Shift));
        CHECK(f.surface.focused() == f.a);

        // From it, Tab goes on from where it is in the tree.
        f.surface.focus(f.b);
        CHECK(f.surface.focused() == f.b);
        f.surface.key(key("Tab", Modifier::Shift));
        CHECK(f.surface.focused() == f.a);
        f.surface.pointer(down(175, 75));
        f.surface.pointer(up(175, 75));
        CHECK(f.surface.focused() == f.b);
        f.surface.key(key("Tab"));
        CHECK(f.surface.focused() == f.inner);

        // With no Tab stop, Tab leaves focus where it is.
        f.surface.setTabStop(f.a, false);
        f.surface.setTabStop(f.inner, false);
        f.surface.focus(f.b);
        f.surface.key(key("Tab"));
        CHECK(f.surface.focused() == f.b);
    }

    TEST_CASE("disabled subtrees swallow activation and wheel, keep hover, and lose focus and capture")
    {
        Row f;
        Recorder r(f.surface);
        f.surface.setFocusable(f.a, true);
        f.surface.setFocusable(f.inner, true);
        f.surface.pointer(down(110, 10));
        REQUIRE(f.surface.focused() == f.inner);
        r.take();

        soundor::a11y::Properties disabled;
        disabled.state.disabled = true;
        f.surface.setAccessibility(f.b, disabled);
        CHECK(f.surface.focused() == noNode);
        CHECK(r.take() == std::vector { at(f.inner, "blur"), at(f.inner, "cancel") });
        f.surface.focus(f.inner);
        CHECK(f.surface.focused() == noNode);
        f.surface.pointer(up(110, 10));
        f.surface.pointer(pointer(PointerInput::Phase::Down, 110, 10, 2, 2));
        f.surface.pointer(pointer(PointerInput::Phase::Up, 110, 10, 0, 2));
        f.surface.wheel({ .position = { 110, 10 }, .deltaY = 3 });
        CHECK(r.take().empty());
        f.surface.pointer(move(110, 10));
        CHECK(r.take() == std::vector { at(f.inner, "move") });
        CHECK(f.surface.hitTest({ 110, 10 }) == f.inner);
        f.surface.key(key("Tab"));
        CHECK(f.surface.focused() == f.a);
        f.surface.key(key("Tab"));
        CHECK(f.surface.focused() == f.a);
        r.take();

        soundor::a11y::Properties readOnly;
        readOnly.state.readOnly = true;
        f.surface.setAccessibility(f.b, {});
        f.surface.setAccessibility(f.inner, readOnly);
        f.surface.pointer(down(110, 10));
        f.surface.pointer(up(110, 10));
        CHECK(f.surface.focused() == f.inner);
        CHECK(r.last.type == Event::Type::Click);
        f.surface.key(key("Enter"));
        CHECK(r.last.target == f.inner);
        CHECK(r.last.type == Event::Type::KeyDown);
    }

    TEST_CASE("hover enters from the outside in and leaves from the inside out")
    {
        Row f;
        Recorder r(f.surface);
        f.surface.pointer(move(10, 10));
        CHECK(r.take() == std::vector { at(f.root, "enter"), at(f.a, "enter"), at(f.a, "move") });
        f.surface.pointer(move(110, 10));
        CHECK(r.take()
              == std::vector { at(f.a, "leave"), at(f.b, "enter"), at(f.inner, "enter"), at(f.inner, "move") });
        f.surface.pointer(pointer(PointerInput::Phase::Leave, 0, 0));
        CHECK(r.take() == std::vector { at(f.inner, "leave"), at(f.b, "leave"), at(f.root, "leave") });
    }

    TEST_CASE("a press captures the pointer and a release clicks the common ancestor")
    {
        Row f;
        Recorder r(f.surface);
        f.surface.pointer(move(110, 10));
        r.take();

        CHECK(f.surface.pointer(down(110, 10)));
        CHECK(r.take() == std::vector { at(f.inner, "down") });
        CHECK(r.last.offset.x == 10);
        CHECK(r.last.button == 0);

        // Dragging outside still goes to the pressed node, and hover is frozen.
        f.surface.pointer(move(10, 10, 1));
        CHECK(r.take() == std::vector { at(f.inner, "move") });

        // Released over a sibling of b: the click goes to their common ancestor.
        f.surface.pointer(up(10, 10));
        CHECK(r.take()
              == std::vector { at(f.inner, "up"), at(f.root, "click"), at(f.inner, "leave"), at(f.b, "leave"),
                               at(f.a, "enter") });

        f.surface.pointer(down(10, 10));
        f.surface.pointer(up(12, 12));
        CHECK(r.take() == std::vector { at(f.a, "down"), at(f.a, "up"), at(f.a, "click") });
    }

    TEST_CASE("a click says which of a series it is, and the second is a double click")
    {
        Row f;
        Recorder r(f.surface);
        const auto press = [&](int clicks)
        {
            auto input = down(10, 10);
            input.clicks = clicks;
            f.surface.pointer(input);
            r.take();
            f.surface.pointer(up(10, 10));
            return r.take();
        };
        CHECK(press(1) == std::vector { at(f.a, "up"), at(f.a, "click") });
        CHECK(r.last.detail == 1);
        CHECK(press(2) == std::vector { at(f.a, "up"), at(f.a, "click"), at(f.a, "dblclick") });
        CHECK(r.last.type == Event::Type::DoubleClick);
        CHECK(r.last.detail == 2);
        CHECK(r.last.button == 0);
        CHECK(r.last.offset.x == 10);
        // A third is a click of its own, as on the Web.
        CHECK(press(3) == std::vector { at(f.a, "up"), at(f.a, "click") });
        CHECK(r.last.detail == 3);
        // Nonsense counts are a single click.
        CHECK(press(0) == std::vector { at(f.a, "up"), at(f.a, "click") });
        CHECK(r.last.detail == 1);
    }

    TEST_CASE("a click's count is its press's, and other events have none")
    {
        Row f;
        Recorder r(f.surface);
        auto first = pointer(PointerInput::Phase::Down, 10, 10, 1, 0);
        first.clicks = 2;
        f.surface.pointer(first);
        CHECK(r.last.type == Event::Type::PointerDown);
        CHECK(r.last.detail == 0);
        // A second button going down does not start another series.
        auto second = pointer(PointerInput::Phase::Down, 10, 10, 3, 2);
        second.clicks = 1;
        f.surface.pointer(second);
        f.surface.pointer(pointer(PointerInput::Phase::Up, 10, 10, 1, 2));
        CHECK(r.last.detail == 0);
        r.take();
        f.surface.pointer(up(12, 12));
        CHECK(r.take() == std::vector { at(f.a, "up"), at(f.a, "click"), at(f.a, "dblclick") });
    }

    TEST_CASE("a node the click removed is not double-clicked")
    {
        Row f;
        std::vector<std::string> events;
        f.surface.setEventSink(
            [&](const Event& event)
            {
                if (event.type == Event::Type::Click)
                {
                    events.emplace_back("click");
                    f.surface.removeChild(f.root, f.a);
                }
                if (event.type == Event::Type::DoubleClick)
                    events.emplace_back("dblclick");
                return false;
            });
        auto input = down(10, 10);
        input.clicks = 2;
        f.surface.pointer(input);
        f.surface.pointer(up(10, 10));
        CHECK(events == std::vector<std::string> { "click" });
    }

    TEST_CASE("only the primary button clicks, and only when all buttons are up")
    {
        Row f;
        Recorder r(f.surface);
        f.surface.pointer(pointer(PointerInput::Phase::Down, 10, 10, 2, 2));
        f.surface.pointer(pointer(PointerInput::Phase::Up, 10, 10, 0, 2));
        const auto events = r.take();
        CHECK(std::find(events.begin(), events.end(), at(f.a, "click")) == events.end());
    }

    TEST_CASE("the secondary button asks for a context menu at the pressed node")
    {
        Row f;
        Recorder r(f.surface);
        f.surface.pointer(move(110, 10));
        r.take();
        f.surface.pointer(pointer(PointerInput::Phase::Down, 115, 20, 2, 2));
        CHECK(r.take() == std::vector { at(f.inner, "down"), at(f.inner, "contextmenu") });
        CHECK(r.last.button == 2);
        CHECK(r.last.buttons == 2);
        CHECK(r.last.position.x == 115);
        CHECK(r.last.offset.x == 15);
        CHECK(r.last.offset.y == 20);
        f.surface.pointer(pointer(PointerInput::Phase::Up, 115, 20, 0, 2));
        CHECK(r.take() == std::vector { at(f.inner, "up") });
        // Not the primary or middle buttons; and not where nothing is hit.
        f.surface.pointer(down(110, 10));
        f.surface.pointer(up(110, 10));
        f.surface.pointer(pointer(PointerInput::Phase::Down, 110, 10, 4, 1));
        f.surface.pointer(pointer(PointerInput::Phase::Up, 110, 10, 0, 1));
        const auto events = r.take();
        CHECK(std::find(events.begin(), events.end(), at(f.inner, "contextmenu")) == events.end());
        f.surface.pointer(pointer(PointerInput::Phase::Down, 250, 10, 2, 2));
        CHECK(r.take() == std::vector { at(f.inner, "leave"), at(f.b, "leave"), at(f.root, "leave") });
    }

    TEST_CASE("positions are logical, and bounds follow scrolling where frames do not")
    {
        Surface surface;
        surface.setSize({ 100, 100 });
        surface.setScale(2);
        const NodeId scroller = surface.createNode(NodeType::View);
        Style box = scrolling(sized(100, 50));
        box.padding = { Length::points(5), Length::points(5), Length::points(5), Length::points(5) };
        surface.setStyle(scroller, box);
        surface.insertChild(surface.root().id(), surface.createNode(NodeType::View));
        surface.setStyle(surface.root().children()[0]->id(), sized(100, 20));
        surface.insertChild(surface.root().id(), scroller);
        const NodeId item = surface.createNode(NodeType::View);
        surface.setStyle(item, sized(50, 200));
        surface.insertChild(scroller, item);
        surface.scrollTo(scroller, { 0, 30 });

        CHECK(surface.find(item)->frame().y == 5);
        CHECK(surface.bounds(item).y == 20 + 5 - 30);
        CHECK(surface.bounds(item).height == 200);

        Recorder r(surface);
        surface.pointer(down(15, 40));
        CHECK(r.last.target == item);
        CHECK(r.last.position.x == 15);
        CHECK(r.last.position.y == 40);
        CHECK(r.last.offset.x == 10);
        CHECK(r.last.offset.y == 45);
    }

    TEST_CASE("hover and focus move between the content and the overlay")
    {
        Row f;
        const NodeId overlay = f.surface.overlay().id();
        const NodeId floating = f.surface.createNode(NodeType::View);
        Style box = sized(50, 50);
        box.position = Position::Absolute;
        box.inset.left = Length::points(100);
        f.surface.setStyle(floating, box);
        f.surface.insertChild(overlay, floating);
        f.surface.setFocusable(f.a, true);
        f.surface.setFocusable(floating, true);

        Recorder r(f.surface);
        f.surface.pointer(move(10, 10));
        r.take();
        f.surface.pointer(move(110, 10));
        CHECK(r.take()
              == std::vector { at(f.a, "leave"), at(f.root, "leave"), at(overlay, "enter"), at(floating, "enter"),
                               at(floating, "move") });
        // A press and release across the layers clicks nothing.
        f.surface.pointer(down(110, 10));
        f.surface.pointer(up(10, 10));
        const auto events = r.take();
        CHECK(std::find(events.begin(), events.end(), at(f.root, "click")) == events.end());
        CHECK(std::find(events.begin(), events.end(), at(overlay, "click")) == events.end());
        // Tab goes through the content, then the overlay.
        f.surface.focus(f.a);
        CHECK(f.surface.key(key("Tab")));
        CHECK(f.surface.focused() == floating);
        CHECK(f.surface.key(key("Tab")));
        CHECK(f.surface.focused() == f.a);
    }

    TEST_CASE("the cursor is the hovered or pressed node's, else its nearest ancestor's")
    {
        Row f;
        CHECK(f.surface.cursor() == Cursor::Default); // no pointer yet
        f.surface.pointer(move(110, 10));
        CHECK(f.surface.cursor() == Cursor::Default); // auto all the way up: the arrow

        Style resize = sized(100, 100);
        resize.cursor = Cursor::EwResize;
        f.surface.setStyle(f.b, resize);
        CHECK(f.surface.cursor() == Cursor::EwResize); // inner's parent's
        Style crosshair = sized(50, 50);
        crosshair.cursor = Cursor::Crosshair;
        f.surface.setStyle(f.inner, crosshair);
        CHECK(f.surface.cursor() == Cursor::Crosshair);
        CHECK(f.surface.cursor(2) == Cursor::Default); // another pointer's own

        // A press keeps the pressed node's cursor while dragging elsewhere.
        f.surface.pointer(down(110, 10));
        f.surface.pointer(move(10, 10, 1));
        CHECK(f.surface.cursor() == Cursor::Crosshair);
        f.surface.pointer(up(10, 10));
        CHECK(f.surface.cursor() == Cursor::Default); // over a

        // A text input's own is the I-beam, which its style replaces.
        const NodeId input = f.surface.createNode(NodeType::Input);
        f.surface.setStyle(input, sized(100, 100));
        f.surface.removeChild(f.root, f.a);
        f.surface.insertChild(f.root, input, f.b);
        f.surface.pointer(move(10, 10));
        CHECK(f.surface.cursor() == Cursor::Text);
        Style disabled = sized(100, 100);
        disabled.cursor = Cursor::Default;
        f.surface.setStyle(input, disabled);
        CHECK(f.surface.cursor() == Cursor::Default);

        // A node the pointer was over that left the tree no longer counts.
        f.surface.pointer(move(110, 10));
        f.surface.removeChild(f.b, f.inner);
        CHECK(f.surface.cursor() == Cursor::EwResize);
        f.surface.pointer(pointer(PointerInput::Phase::Leave, 0, 0));
        CHECK(f.surface.cursor() == Cursor::Default);
    }

    TEST_CASE("hover follows what changes under a pointer that does not move")
    {
        Row f;
        Recorder r(f.surface);
        f.surface.pointer(move(10, 10));
        r.take();
        f.surface.refreshHover();
        CHECK(r.take().empty()); // nothing changed under it

        // A node appears under the pointer: entered, without a move.
        const NodeId cover = f.surface.createNode(NodeType::View);
        Style covering = sized(50, 50);
        covering.cursor = Cursor::Pointer;
        f.surface.setStyle(cover, covering);
        f.surface.insertChild(f.a, cover);
        f.surface.refreshHover();
        CHECK(r.take() == std::vector { at(cover, "enter") });
        CHECK(r.last.related == noNode);
        CHECK(r.last.offset.x == 10);
        CHECK(f.surface.cursor() == Cursor::Pointer);
        f.surface.refreshHover();
        CHECK(r.take().empty()); // once

        // It goes: hover is back on its parent, which it never left.
        f.surface.removeChild(f.a, cover);
        f.surface.refreshHover();
        CHECK(r.take().empty());
        CHECK(f.surface.cursor() == Cursor::Default);

        // The layout moves another node under it.
        f.surface.setStyle(f.a, sized(0, 100));
        f.surface.refreshHover();
        CHECK(r.take() == std::vector { at(f.a, "leave"), at(f.b, "enter"), at(f.inner, "enter") });

        // Not while pressed: the pressed node keeps the pointer.
        f.surface.pointer(down(10, 10));
        r.take();
        f.surface.setStyle(f.a, sized(100, 100));
        f.surface.refreshHover();
        CHECK(r.take().empty());
        f.surface.pointer(up(10, 10));
        CHECK(r.take()
              == std::vector { at(f.inner, "up"), at(f.root, "click"), at(f.inner, "leave"), at(f.b, "leave"),
                               at(f.a, "enter") });

        // Nor once the pointer left the view, nor for a lifted touch.
        f.surface.pointer(pointer(PointerInput::Phase::Leave, 10, 10));
        r.take();
        f.surface.setStyle(f.a, sized(0, 100));
        f.surface.refreshHover();
        CHECK(r.take().empty());
        PointerInput touch = move(10, 10);
        touch.type = PointerType::Touch;
        touch.pointerId = 2;
        f.surface.pointer(touch);
        r.take();
        f.surface.setStyle(f.a, sized(100, 100));
        f.surface.refreshHover();
        CHECK(r.take().empty());
    }

    TEST_CASE("hover follows content scrolled under a pointer that does not move")
    {
        Surface surface;
        surface.setSize({ 100, 100 });
        const NodeId scroll = surface.createNode(NodeType::View);
        surface.setStyle(scroll, scrolling(sized(100, 100)));
        surface.insertChild(surface.root().id(), scroll);
        const NodeId first = surface.createNode(NodeType::View);
        const NodeId second = surface.createNode(NodeType::View);
        surface.setStyle(first, sized(100, 100));
        surface.setStyle(second, sized(100, 100));
        surface.insertChild(scroll, first);
        surface.insertChild(scroll, second);
        Recorder r(surface);
        surface.pointer(move(50, 50));
        r.take();
        surface.scrollTo(scroll, { 0, 100 });
        r.take(); // the scroll event, if any
        surface.refreshHover();
        CHECK(r.take() == std::vector { at(first, "leave"), at(second, "enter") });
    }

    TEST_CASE("pointer events say how far the pointer moved since its previous input")
    {
        Row f;
        Recorder r(f.surface);
        f.surface.pointer(move(10, 10));
        CHECK(r.last.movement.x == 0); // its first input
        f.surface.pointer(move(15, 12));
        CHECK(r.last.movement.x == 5);
        CHECK(r.last.movement.y == 2);
        f.surface.pointer(down(15, 12));
        CHECK(r.last.movement.x == 0);
        f.surface.pointer(move(12, 20, 1));
        CHECK(r.last.movement.x == -3);
        CHECK(r.last.movement.y == 8);
        f.surface.refreshHover();
        f.surface.pointer(up(12, 20));
        CHECK(r.last.type == Event::Type::Click);
        CHECK(r.last.movement.x == 0);
    }

    TEST_CASE("a pointer lock holds a press at where it began, and reports only movement")
    {
        Row f;
        Recorder r(f.surface);
        CHECK_FALSE(f.surface.requestPointerLock(f.b)); // no press
        f.surface.pointer(move(110, 10));
        f.surface.pointer(down(110, 10));
        CHECK_FALSE(f.surface.requestPointerLock(f.a)); // not pressing a
        CHECK(f.surface.requestPointerLock(f.b));       // pressing inner, in b
        const auto lock = f.surface.pointerLock().value_or(Surface::PointerLock {});
        CHECK(lock.node == f.b);
        CHECK(lock.pointerId == 1);
        r.take();

        // Far off the view: the event stays where the lock began, at b.
        f.surface.pointer(move(400, -300, 1));
        CHECK(r.take() == std::vector { at(f.b, "move") });
        CHECK(r.last.position.x == 110);
        CHECK(r.last.position.y == 10);
        CHECK(r.last.offset.x == 10);
        CHECK(r.last.movement.x == 290);
        CHECK(r.last.movement.y == -310);

        // Released anywhere: up and click at b, and the lock is over.
        f.surface.pointer(up(900, 900));
        CHECK(r.take() == std::vector { at(f.b, "up"), at(f.b, "click") });
        CHECK_FALSE(f.surface.pointerLock());
        // The pointer shows again where the lock began: movement counts from there.
        f.surface.pointer(move(112, 10));
        CHECK(r.last.movement.x == 2);
        CHECK(r.last.movement.y == 0);
    }

    TEST_CASE("a pointer lock ends early when asked, on cancel, or when its node goes")
    {
        Row f;
        Recorder r(f.surface);
        f.surface.pointer(down(110, 10));
        CHECK(f.surface.requestPointerLock(f.inner));
        f.surface.exitPointerLock();
        CHECK_FALSE(f.surface.pointerLock());
        // Still pressed: the events go on to the node, at real positions.
        r.take();
        f.surface.pointer(move(30, 40, 1));
        CHECK(r.take() == std::vector { at(f.inner, "move") });
        CHECK(r.last.position.x == 30);
        CHECK(r.last.movement.x == -80); // from where the lock began
        f.surface.pointer(up(30, 40));

        f.surface.pointer(down(110, 10));
        CHECK(f.surface.requestPointerLock(f.b));
        f.surface.pointer(pointer(PointerInput::Phase::Cancel, 110, 10));
        CHECK_FALSE(f.surface.pointerLock());

        f.surface.pointer(down(110, 10));
        CHECK(f.surface.requestPointerLock(f.b));
        f.surface.removeChild(f.root, f.b);
        CHECK_FALSE(f.surface.pointerLock());

        // Touches are not locked.
        PointerInput touch = down(10, 10);
        touch.type = PointerType::Touch;
        touch.pointerId = 3;
        f.surface.pointer(touch);
        CHECK_FALSE(f.surface.requestPointerLock(f.a));
    }

    TEST_CASE("cancel ends the capture without a click")
    {
        Row f;
        Recorder r(f.surface);
        f.surface.pointer(down(10, 10));
        r.take();
        f.surface.pointer(pointer(PointerInput::Phase::Cancel, 10, 10));
        CHECK(r.take() == std::vector { at(f.a, "cancel"), at(f.a, "leave"), at(f.root, "leave") });
        f.surface.pointer(move(110, 60));
        CHECK(r.take() == std::vector { at(f.root, "enter"), at(f.b, "enter"), at(f.b, "move") });
    }

    TEST_CASE("removing nodes during dispatch is safe")
    {
        Row f;
        f.surface.setEventSink(
            [&](const Event& event)
            {
                if (event.type == Event::Type::PointerDown)
                    f.surface.releaseNode(f.inner);
                return false;
            });
        f.surface.pointer(down(110, 10));
        f.surface.pointer(move(120, 10, 1));
        f.surface.pointer(up(120, 10));
        CHECK(f.surface.hitTest({ 110, 10 }) == f.b);
    }

    TEST_CASE("pressing focuses the nearest focusable node; preventDefault keeps focus")
    {
        Row f;
        Recorder r(f.surface);
        f.surface.setFocusable(f.b, true);
        f.surface.pointer(down(110, 10));
        f.surface.pointer(up(110, 10));
        CHECK(f.surface.focused() == f.b);
        auto events = r.take();
        CHECK(std::find(events.begin(), events.end(), at(f.b, "focus")) != events.end());

        r.prevent = Event::Type::PointerDown;
        f.surface.pointer(down(10, 10));
        f.surface.pointer(up(10, 10));
        CHECK(f.surface.focused() == f.b);

        r.prevent.reset();
        f.surface.pointer(down(10, 10));
        CHECK(f.surface.focused() == noNode);
        events = r.take();
        CHECK(std::find(events.begin(), events.end(), at(f.b, "blur")) != events.end());
    }

    TEST_CASE("keys go to the focused node, or the root")
    {
        Row f;
        Recorder r(f.surface);
        CHECK_FALSE(f.surface.key(key("a")));
        CHECK(r.take() == std::vector { at(f.root, "keydown") });

        f.surface.setFocusable(f.a, true);
        f.surface.focus(f.a);
        r.take();
        r.prevent = Event::Type::KeyDown;
        CHECK(f.surface.key(key("Enter")));
        CHECK(r.take() == std::vector { at(f.a, "keydown") });
        CHECK(r.last.key == "Enter");
    }

    TEST_CASE("Tab and Shift+Tab move focus in tree order")
    {
        Row f;
        Recorder r(f.surface);
        f.surface.setFocusable(f.a, true);
        f.surface.setFocusable(f.inner, true);
        CHECK(f.surface.key(key("Tab")));
        CHECK(f.surface.focused() == f.a);
        CHECK(f.surface.key(key("Tab")));
        CHECK(f.surface.focused() == f.inner);
        CHECK(f.surface.key(key("Tab")));
        CHECK(f.surface.focused() == f.a);
        CHECK(f.surface.key(key("Tab", Modifier::Shift)));
        CHECK(f.surface.focused() == f.inner);
        CHECK_FALSE(f.surface.key(key("Tab", Modifier::Control)));

        // A keydown listener can take Tab for itself.
        r.prevent = Event::Type::KeyDown;
        f.surface.key(key("Tab"));
        CHECK(f.surface.focused() == f.inner);
    }

    TEST_CASE("text goes to the focused node only")
    {
        Row f;
        Recorder r(f.surface);
        CHECK_FALSE(f.surface.text({ "x" }));
        f.surface.setFocusable(f.a, true);
        f.surface.focus(f.a);
        r.take();
        CHECK(f.surface.text({ "é" }));
        CHECK(r.take() == std::vector { at(f.a, "input") });
        CHECK(r.last.text == "é");
    }

    TEST_CASE("focus follows the tree: unfocusable or detached nodes lose it")
    {
        Row f;
        f.surface.focus(f.a); // not focusable: ignored
        CHECK(f.surface.focused() == noNode);
        f.surface.setFocusable(f.inner, true);
        f.surface.focus(f.inner);
        f.surface.removeChild(f.root, f.b);
        CHECK(f.surface.focused() == noNode);
    }

    TEST_CASE("wheel goes to the node under the pointer")
    {
        Row f;
        Recorder r(f.surface);
        r.prevent = Event::Type::Wheel;
        CHECK(f.surface.wheel({ .position = { 110, 10 }, .deltaX = 0, .deltaY = 3, .unit = WheelInput::Unit::Line }));
        CHECK(r.take() == std::vector { at(f.inner, "wheel") });
        CHECK(r.last.deltaY == 3);
        CHECK(r.last.deltaUnit == WheelInput::Unit::Line);
        CHECK_FALSE(f.surface.wheel({ .position = { 500, 10 } }));
    }
}

TEST_CASE("a mouse near a scroll view's edge grows its bar over a track")
{
    ScrollbarFixture f;
    CHECK_FALSE(f.node().scrollbarGrown(true));
    f.hover(87, 50);
    CHECK_FALSE(f.node().scrollbarGrown(true));
    f.hover(88, 50);
    CHECK(f.node().scrollbarGrown(true));
    // Nothing to scroll across: no track there.
    f.hover(50, 95);
    CHECK_FALSE(f.node().scrollbarGrown(true));
    CHECK_FALSE(f.node().scrollbarGrown(false));
    f.hover(95, 50);
    CHECK(f.node().scrollbarGrown(true));
    f.mouse(PointerInput::Phase::Leave, 300, 50);
    CHECK_FALSE(f.node().scrollbarGrown(true));
}

TEST_CASE("scrollbar tracks cover padding and retain the content-box scroll range")
{
    ScrollbarFixture f;
    Style style = scrolling(ScrollbarFixture::sized(100, 100));
    style.padding = { Length::points(10), Length::points(10), Length::points(10), Length::points(10) };
    f.surface.setStyle(f.scroller, style);
    f.surface.setStyle(f.content, ScrollbarFixture::sized(400, 400));
    // The rightmost and bottommost strips are padding, outside the content box.
    f.hover(95, 10);
    CHECK(f.node().scrollbarGrown(true));
    CHECK(f.press(95, 10));
    // Extent includes trailing padding: 410, with 80 in view and 330 to scroll.
    const float travel = 100 - 100.0f * 80 / 410;
    f.drag(95, 10 + travel);
    CHECK(f.node().scrollOffset().y == doctest::Approx(330));
    f.release(95, 10 + travel);
    f.hover(10, 95);
    CHECK(f.node().scrollbarGrown(false));
    CHECK(f.press(10, 95));
    f.drag(10 + travel, 95);
    CHECK(f.node().scrollOffset().x == doctest::Approx(330));
    f.release(10 + travel, 95);
}

TEST_CASE("a scroll view's bar drags, wherever the pointer goes, and keeps it from the plugin")
{
    ScrollbarFixture f;
    f.surface.setFocusable(f.content, true);
    f.surface.focus(f.content);
    f.hover(95, 10);
    std::vector<int> events;
    f.surface.setEventSink(
        [&](const Event& event)
        {
            events.push_back(static_cast<int>(event.type));
            return false;
        });
    CHECK(f.press(95, 10));
    CHECK(f.node().scrollbarPressed(true));
    // Pressed on it: it stays. 75 to travel for 300 to scroll.
    CHECK(f.node().scrollOffset().y == 0);
    f.drag(95, 20);
    CHECK(f.node().scrollOffset().y == 40);
    CHECK(f.node().scrollbarGrown(true));
    f.drag(500, 30);
    CHECK(f.node().scrollOffset().y == 80);
    CHECK(f.node().scrollbarGrown(true));
    f.release(500, 30);
    CHECK_FALSE(f.node().scrollbarPressed(true));
    CHECK_FALSE(f.node().scrollbarGrown(true));
    // Only the scrolling, of what happened; focus is where it was.
    CHECK(events.size() == 2);
    CHECK(std::ranges::all_of(events, [](int type) { return type == static_cast<int>(Event::Type::Scroll); }));
    CHECK(f.surface.focused() == f.content);
    f.hover(95, 90);
    CHECK(f.node().scrollOffset().y == 80);
}

TEST_CASE("a press on a scroll view's track jumps there, and drags from there")
{
    ScrollbarFixture f;
    f.hover(95, 60);
    CHECK(f.press(95, 60));
    // The middle of the 25 long bar at 60: 47.5 of its 75 to travel.
    CHECK(f.node().scrollOffset().y == 190);
    f.drag(95, 70);
    CHECK(f.node().scrollOffset().y == 230);
    // Past the end, and back: under the pointer again only from there.
    f.drag(95, 500);
    CHECK(f.node().scrollOffset().y == 300);
    f.drag(95, 95);
    CHECK(f.node().scrollOffset().y == 300);
    f.drag(95, 80);
    CHECK(f.node().scrollOffset().y == doctest::Approx(270));
    f.release(95, 80);
}

TEST_CASE("only the primary button of a mouse takes a scroll view's track")
{
    ScrollbarFixture f;
    f.hover(95, 60);
    f.mouse(PointerInput::Phase::Down, 95, 60, 2, 2);
    CHECK(f.node().scrollOffset().y == 0);
    CHECK_FALSE(f.node().scrollbarPressed(true));
    f.mouse(PointerInput::Phase::Up, 95, 60, 2, 0);

    ScrollbarFixture touched;
    PointerInput touch;
    touch.type = PointerType::Touch;
    touch.position = { 95, 60 };
    touch.phase = PointerInput::Phase::Down;
    touch.button = 0;
    touch.buttons = 1;
    touched.surface.pointer(touch);
    CHECK_FALSE(touched.node().scrollbarGrown(true));
    CHECK(touched.node().scrollOffset().y == 0);
}

TEST_CASE("a scroll view without indicators leaves its edge to its content")
{
    ScrollbarFixture f;
    f.surface.setScrollIndicators(f.scroller, false);
    f.hover(95, 60);
    CHECK_FALSE(f.node().scrollbarGrown(true));
    f.press(95, 60);
    CHECK(f.node().scrollOffset().y == 0);
    f.release(95, 60);
    CHECK(f.surface.hitTest({ 95, 60 }) == f.content);
}

TEST_CASE("a scroll view let go of mid-drag forgets it")
{
    ScrollbarFixture f;
    f.hover(95, 10);
    f.press(95, 10);
    f.surface.removeChild(f.surface.root().id(), f.scroller);
    f.drag(95, 40);
    f.release(95, 40);
    CHECK(f.node().scrollOffset().y == 0);
    CHECK_FALSE(f.node().scrollbarPressed(true));
}

TEST_SUITE("ui::Surface user activation")
{
    TEST_CASE("presses, releases, keys and accessibility actions activate the view, once")
    {
        Surface surface;
        surface.setSize({ 100, 100 });
        surface.layout();
        CHECK_FALSE(surface.hasUserActivation());
        CHECK_FALSE(surface.consumeUserActivation());

        PointerInput press { .phase = PointerInput::Phase::Down, .position = { 10, 10 }, .button = 0, .buttons = 1 };
        surface.pointer(press);
        CHECK(surface.hasUserActivation());
        CHECK(surface.consumeUserActivation());
        CHECK_FALSE(surface.consumeUserActivation());

        PointerInput release = press;
        release.phase = PointerInput::Phase::Up;
        release.buttons = 0;
        surface.pointer(release);
        CHECK(surface.consumeUserActivation());

        surface.key(KeyInput { .key = "Enter" });
        CHECK(surface.consumeUserActivation());

        const NodeId node = surface.createNode(NodeType::View);
        surface.insertChild(surface.root().id(), node);
        CHECK_FALSE(surface.accessibilityAction(node, "activate"));
        CHECK(surface.consumeUserActivation());
    }

    TEST_CASE("moves, Escape, lone modifiers, focus and blur do not")
    {
        Surface surface;
        surface.setSize({ 100, 100 });
        surface.layout();
        surface.pointer(PointerInput { .phase = PointerInput::Phase::Move, .position = { 10, 10 } });
        surface.key(KeyInput { .key = "Escape" });
        surface.key(KeyInput { .key = "Shift" });
        surface.key(KeyInput { .down = false, .key = "a" });
        const NodeId node = surface.createNode(NodeType::View);
        surface.setFocusable(node, true);
        surface.insertChild(surface.root().id(), node);
        surface.accessibilityAction(node, "focus");
        surface.accessibilityAction(node, "blur");
        CHECK_FALSE(surface.hasUserActivation());
    }
}
