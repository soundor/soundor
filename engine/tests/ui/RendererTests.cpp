#include "../web/WebTestSupport.h"

#include <soundor/platform/Resources.h>

#include <cstdint>
#include <cstdlib>
#include <string>
#include <vector>

using namespace soundor;
using test::WebFixture;

namespace
{
    constexpr const char* imports = "import { root, createView, createText, createImage } "
                                    "from 'soundor:ui';\n";

    struct Pixel
    {
        int r = 0;
        int g = 0;
        int b = 0;
        int a = 0;
    };

    RuntimeHost::Options withImages()
    {
        RuntimeHost::Options options;
        options.resources = std::make_shared<platform::DirectoryResources>(SOUNDOR_TEST_FIXTURES "/images");
        return options;
    }

    // A view of `width`×`height` logical pixels, rendered at `scale`.
    struct RenderFixture : WebFixture
    {
        explicit RenderFixture(float width = 100, float height = 100, float scale = 1) : WebFixture(withImages())
        {
            host.surface().setSize({ width, height });
            host.surface().setScale(scale);
            pixelWidth = static_cast<int>(width * scale);
            pixelHeight = static_cast<int>(height * scale);
        }

        void render()
        {
            pixels.assign(static_cast<std::size_t>(pixelWidth) * static_cast<std::size_t>(pixelHeight), 0);
            host.render({ pixels.data(), pixelWidth, pixelHeight, static_cast<std::size_t>(pixelWidth) * 4 });
        }

        // Unpremultiplied, at device pixel (x, y).
        [[nodiscard]] Pixel at(int x, int y) const
        {
            const std::uint32_t value = pixels[(static_cast<std::size_t>(y) * static_cast<std::size_t>(pixelWidth))
                                               + static_cast<std::size_t>(x)];
            const int a = static_cast<int>(value >> 24);
            const auto channel = [&](int shift)
            {
                const int premultiplied = static_cast<int>((value >> shift) & 0xFF);
                return a == 0 ? 0 : (premultiplied * 255 + a / 2) / a;
            };
            return { channel(16), channel(8), channel(0), a };
        }

        [[nodiscard]] int countWhere(int x0, int y0, int x1, int y1, bool (*predicate)(const Pixel&)) const
        {
            int count = 0;
            for (int y = y0; y < y1; ++y)
                for (int x = x0; x < x1; ++x)
                    count += predicate(at(x, y)) ? 1 : 0;
            return count;
        }

        std::vector<std::uint32_t> pixels;
        int pixelWidth = 0;
        int pixelHeight = 0;
    };

    bool isRed(const Pixel& p)
    {
        return p.r > 200 && p.g < 60 && p.b < 60 && p.a > 200;
    }
    bool isBlue(const Pixel& p)
    {
        return p.b > 200 && p.r < 60 && p.g < 60 && p.a > 200;
    }
    bool isDark(const Pixel& p)
    {
        return p.a > 100 && p.r < 120 && p.g < 120 && p.b < 120;
    }
    bool isClear(const Pixel& p)
    {
        return p.a == 0;
    }
} // namespace

TEST_SUITE("ui::Renderer")
{
    TEST_CASE("draws backgrounds and borders where layout put them")
    {
        RenderFixture f;
        f.run(std::string(imports) + R"(
            root.appendChild(createView({ position: 'absolute', left: 10, top: 20, width: 50, height: 30,
                                          backgroundColor: '#00f', borderWidth: 4, borderColor: 'red' }));
        )");
        f.render();
        CHECK(isClear(f.at(5, 5)));
        CHECK(isRed(f.at(11, 21)));  // border
        CHECK(isRed(f.at(58, 48)));  // border, bottom right
        CHECK(isBlue(f.at(35, 35))); // inside
        CHECK(isClear(f.at(61, 35)));
    }

    TEST_CASE("draws outlines outside the box, taking no room")
    {
        RenderFixture f;
        f.run(std::string(imports) + R"(
            const outlined = createView({ position: 'absolute', left: 20, top: 20, width: 40, height: 30,
                                          backgroundColor: '#00f', outlineWidth: 3, outlineOffset: 2,
                                          outlineColor: 'red' });
            root.appendChild(outlined);
            // A translucent leaf's layer holds its outline too.
            root.appendChild(createView({ position: 'absolute', left: 80, top: 20, width: 20, height: 20,
                                          backgroundColor: '#00f', opacity: 0.99, outlineWidth: 3,
                                          outlineColor: 'red' }));
            globalThis.result = JSON.stringify(outlined.layout);
        )");
        CHECK(f.eval("result").asString() == R"({"x":20,"y":20,"width":40,"height":30})");
        f.render();
        CHECK(isRed(f.at(16, 35)));   // the outline, 2 to 5 left of the box
        CHECK(isClear(f.at(18, 35))); // the offset
        CHECK(isBlue(f.at(21, 35)));  // the box
        CHECK(isRed(f.at(63, 52)));   // bottom right
        CHECK(isClear(f.at(66, 35)));
        CHECK(isRed(f.at(78, 30)));
        CHECK(isBlue(f.at(90, 30)));
    }

    TEST_CASE("draws box shadows outside the box, and inset ones inside it")
    {
        RenderFixture f;
        f.run(std::string(imports) + R"(
            // Sharp, moved: x 14 to 44, y 14 to 34, under the box at 10 to 40, 10 to 30.
            const shadowed = createView({ position: 'absolute', left: 10, top: 10, width: 30, height: 20,
                                          backgroundColor: '#00f',
                                          boxShadow: [{ offsetX: 4, offsetY: 4, color: 'red' }] });
            root.appendChild(shadowed);
            // Never under a translucent box.
            root.appendChild(createView({ position: 'absolute', left: 50, top: 10, width: 10, height: 10,
                                          backgroundColor: 'rgba(0, 0, 255, 0.5)',
                                          boxShadow: [{ offsetX: 4, color: 'red' }] }));
            // Spread around a circle (radius 10 + 3), nothing inside it.
            root.appendChild(createView({ position: 'absolute', left: 70, top: 5, width: 20, height: 20,
                                          borderRadius: 10, boxShadow: [{ spread: 3, color: 'red' }] }));
            // Blurred: sigma 5, fading out within 15.
            root.appendChild(createView({ position: 'absolute', left: 10, top: 50, width: 20, height: 20,
                                          backgroundColor: '#00f', boxShadow: [{ blur: 10, color: 'red' }] }));
            // Inset, inside the border: the padding box (62 to 88) less itself moved 5 right.
            root.appendChild(createView({ position: 'absolute', left: 60, top: 50, width: 30, height: 30,
                                          backgroundColor: '#00f', borderWidth: 2, borderColor: 'black',
                                          boxShadow: [{ inset: true, offsetX: 5, color: 'red' }] }));
            globalThis.result = JSON.stringify(shadowed.layout);
        )");
        CHECK(f.eval("result").asString() == R"({"x":10,"y":10,"width":30,"height":20})");
        f.render();
        CHECK(isBlue(f.at(12, 12)));
        CHECK(isBlue(f.at(38, 28))); // the box over its shadow
        CHECK(isRed(f.at(42, 20)));
        CHECK(isRed(f.at(20, 32)));
        CHECK(isRed(f.at(42, 32)));
        CHECK(isClear(f.at(12, 32))); // the offset leaves the corner
        CHECK(isClear(f.at(45, 20)));

        CHECK(f.at(57, 15).r < 60); // the translucent box: no shadow under it
        CHECK(isRed(f.at(62, 15)));

        CHECK(isRed(f.at(80, 3)));
        CHECK(isClear(f.at(80, 15))); // inside the circle
        CHECK(isClear(f.at(68, 4)));  // outside the grown circle's corner

        const Pixel edge = f.at(31, 60);
        CHECK(edge.a > 60);
        CHECK(edge.a < 200);
        CHECK(f.at(46, 60).a < 8);

        CHECK(isRed(f.at(64, 65)));
        CHECK(isBlue(f.at(80, 65)));
        CHECK(isDark(f.at(61, 65))); // the border, over the shadow
        CHECK(isClear(f.at(58, 65)));
    }

    TEST_CASE("rounds corners, applies opacity, and clips children to overflow")
    {
        RenderFixture f;
        f.run(std::string(imports) + R"(
            root.appendChild(createView({ position: 'absolute', left: 0, top: 0, width: 40, height: 40,
                                          backgroundColor: 'rgb(255 0 0)', borderRadius: 20 }));
            root.appendChild(createView({ position: 'absolute', left: 50, top: 0, width: 40, height: 40,
                                          backgroundColor: 'red', opacity: 0.5 }));
            const clip = createView({ position: 'absolute', left: 0, top: 50, width: 20, height: 20,
                                      overflow: 'hidden' });
            clip.appendChild(createView({ width: 60, height: 20, backgroundColor: 'blue' }));
            root.appendChild(clip);
            const free = createView({ position: 'absolute', left: 0, top: 75, width: 20, height: 20 });
            free.appendChild(createView({ width: 60, height: 20, backgroundColor: 'blue' }));
            root.appendChild(free);
        )");
        f.render();
        CHECK(isClear(f.at(1, 1))); // outside the rounded corner
        CHECK(isRed(f.at(20, 20)));
        CHECK(f.at(70, 20).a == doctest::Approx(128).epsilon(0.02));
        CHECK(isBlue(f.at(10, 60)));
        CHECK(isClear(f.at(40, 60))); // clipped
        CHECK(isBlue(f.at(40, 85)));  // overflow visible
    }

    TEST_CASE("opacity is the whole node's, whether it is drawn with a layer or without")
    {
        RenderFixture f(160, 50);
        f.run(std::string(imports) + R"(
            root.appendChild(createView({ position: 'absolute', left: 0, top: 0, width: 160, height: 50,
                                          backgroundColor: 'white' }));
            // A single shape: drawn with the opacity in its paint.
            root.appendChild(createView({ position: 'absolute', left: 0, top: 0, width: 40, height: 40,
                                          backgroundColor: 'red', borderRadius: 10, opacity: 0.5 }));
            // A border over the background: one picture, then the opacity.
            root.appendChild(createView({ position: 'absolute', left: 50, top: 0, width: 40, height: 40,
                                          backgroundColor: 'red', borderWidth: 8, borderColor: 'blue',
                                          opacity: 0.5 }));
            // A child over its parent's background: the same.
            const parent = createView({ position: 'absolute', left: 100, top: 0, width: 40, height: 40,
                                        backgroundColor: 'red', opacity: 0.5 });
            parent.appendChild(createView({ width: 20, height: 40, backgroundColor: 'blue' }));
            root.appendChild(parent);
        )");
        f.render();
        const auto near = [](const Pixel& p, int r, int g, int b)
        { return std::abs(p.r - r) <= 3 && std::abs(p.g - g) <= 3 && std::abs(p.b - b) <= 3 && p.a == 255; };
        CHECK(near(f.at(20, 20), 255, 128, 128));
        CHECK(near(f.at(1, 1), 255, 255, 255)); // outside the rounded corner
        // Blue at half opacity over white, not over the red under it.
        CHECK(near(f.at(52, 20), 128, 128, 255));
        CHECK(near(f.at(70, 20), 255, 128, 128));
        CHECK(near(f.at(110, 20), 128, 128, 255));
        CHECK(near(f.at(130, 20), 255, 128, 128));
    }

    TEST_CASE("renders at the device scale")
    {
        RenderFixture f(50, 50, 2);
        f.run(std::string(imports) + R"(
            root.appendChild(createView({ position: 'absolute', left: 10, top: 10, width: 10, height: 10,
                                          backgroundColor: 'red' }));
        )");
        f.render();
        CHECK(isClear(f.at(19, 19)));
        CHECK(isRed(f.at(21, 21)));
        CHECK(isRed(f.at(38, 38)));
        CHECK(isClear(f.at(41, 41)));
    }

    TEST_CASE("draws text in its color, measured with real fonts")
    {
        RenderFixture f(200, 60);
        f.run(std::string(imports) + R"(
            const label = createText('Hello', { fontSize: 24, color: '#000' });
            root.style = { padding: 10, alignItems: 'flex-start' };
            root.appendChild(label);
            const narrow = createText('iiii', { fontSize: 24 });
            const wide = createText('WWWW', { fontSize: 24 });
            root.appendChild(narrow);
            root.appendChild(wide);
            globalThis.result = JSON.stringify([label.layout.width > 30, narrow.layout.width < wide.layout.width,
                                                label.layout.height]);
        )");
        CHECK(f.eval("result").asString() == "[true,true,29]");
        f.render();
        CHECK(f.countWhere(10, 10, 80, 39, isDark) > 40);
        CHECK(f.countWhere(120, 10, 200, 39, isDark) == 0);
    }

    // The fixture fonts (fixtures/images/make-fonts.mjs): every character a
    // box, 1 em wide in box-regular.ttf (400) and 1.5 em in box-bold.ttf (700).
    constexpr const char* fontImports = "import { root, createText, createCanvas, registerFont } from 'soundor:ui';\n";

    TEST_CASE("text is set in the fonts the UI registers, by family")
    {
        RenderFixture f(100, 40);
        f.run(std::string(fontImports) + R"(
            registerFont('Brand', 'box-regular.ttf').then(() => { globalThis.loaded = true; });
            const label = createText('AB', { fontFamily: 'brand', fontSize: 20, color: '#000' });
            root.style = { alignItems: 'flex-start' };
            root.appendChild(label);
            globalThis.result = label.layout.width;
        )");
        CHECK(f.eval("result").asNumber() == 40);
        CHECK(f.tickUntil("globalThis.loaded === true"));
        f.render();
        // Two boxes standing on the baseline, apart by a tenth of an em
        // (which CoreText's smoothing of their edges partly covers).
        CHECK(isDark(f.at(10, 10)));
        CHECK_FALSE(isDark(f.at(20, 10)));
        CHECK(isDark(f.at(30, 10)));
        CHECK(isClear(f.at(50, 10)));
    }

    TEST_CASE("a cut text is drawn with its ellipsis, inside its box")
    {
        RenderFixture f(200, 40);
        f.run(std::string(fontImports) + R"(
            registerFont('Brand', 'box-regular.ttf').then(() => { globalThis.loaded = true; });
            root.appendChild(createText('ABABABAB', { fontFamily: 'Brand', fontSize: 20, color: '#000', width: 100,
                                                      numberOfLines: 1, ellipsizeMode: 'tail' }));
        )");
        CHECK(f.tickUntil("globalThis.loaded === true"));
        f.render();
        // Four boxes of 20, then the ellipsis (at most an em wide).
        CHECK(isDark(f.at(70, 10)));
        CHECK(f.countWhere(81, 0, 100, 24, [](const Pixel& pixel) { return ! isClear(pixel); }) > 0);
        CHECK(f.countWhere(101, 0, 200, 40, isDark) == 0);
    }

    TEST_CASE("a registered family picks the face closest to the weight, as CSS does")
    {
        RenderFixture f;
        f.run(std::string(fontImports) + R"(
            registerFont('Brand', 'box-regular.ttf');
            registerFont('Brand', 'box-bold.ttf', { weight: 'bold' });
            root.style = { alignItems: 'flex-start' };
            const widths = [];
            for (const fontWeight of [100, 400, 500, 600, 700, 900]) {
              const text = createText('AB', { fontFamily: 'Brand', fontSize: 10, fontWeight });
              root.appendChild(text);
              widths.push(text.layout.width);
            }
            globalThis.result = JSON.stringify(widths);
        )");
        CHECK(f.eval("result").asString() == "[20,20,20,30,30,30]");
    }

    TEST_CASE("italic and bold are synthesized when no registered face is")
    {
        RenderFixture f(100, 40);
        f.run(std::string(fontImports) + R"(
            registerFont('Brand', 'box-regular.ttf');
            const style = { position: 'absolute', left: 0, fontFamily: 'Brand', fontSize: 20, color: '#000' };
            root.appendChild(createText('A', { ...style, top: 0 }));
            root.appendChild(createText('A', { ...style, top: 20, fontStyle: 'italic', fontWeight: 'bold' }));
        )");
        f.render();
        // Upright, the box spans x 1 to 19 and 14 px up from the baseline
        // (18, in a 24 px line); slanted a quarter, its top leans right.
        CHECK(isDark(f.at(2, 5)));
        CHECK(isClear(f.at(21, 5)));
        CHECK(isClear(f.at(2, 25)));
        CHECK(isDark(f.at(21, 25)));
    }

    TEST_CASE("text laid out before a font is registered is laid out again in it")
    {
        RenderFixture f;
        f.run(std::string(fontImports) + R"(
            const label = createText('ABCD', { fontFamily: 'Brand', fontSize: 10 });
            root.style = { alignItems: 'flex-start' };
            root.appendChild(label);
            globalThis.before = label.layout.width;
            registerFont('Brand', 'box-bold.ttf', { weight: 700 });
            globalThis.result = label.layout.width;
        )");
        CHECK(f.eval("before").asNumber() != 40);
        CHECK(f.eval("result").asNumber() == 60); // the only face, however heavy
    }

    TEST_CASE("canvases set text in the registered fonts too")
    {
        RenderFixture f;
        f.run(std::string(fontImports) + R"(
            registerFont('Brand', 'box-regular.ttf');
            const canvas = createCanvas();
            root.appendChild(canvas);
            const ctx = canvas.getContext('2d');
            ctx.font = '10px "Brand", sans-serif';
            globalThis.result = ctx.measureText('ABC').width;
        )");
        CHECK(f.eval("result").asNumber() == doctest::Approx(30));
    }

    TEST_CASE("registerFont() rejects what is not a bundled font, and throws for invalid arguments")
    {
        RenderFixture f;
        f.run(std::string(fontImports) + R"(
            globalThis.errors = [];
            const record = (error) => globalThis.errors.push(error.message);
            registerFont('Brand', 'halves.png').catch(record);
            registerFont('Brand', 'nope.ttf').catch(record);
            for (const args of [[''], ['Brand', 3], ['Brand', 'box-bold.ttf', { weight: 0 }],
                                ['Brand', 'box-bold.ttf', { style: 'oblique' }]])
              try { registerFont(...args); } catch (error) { record(error); }
        )");
        CHECK(f.tickUntil("globalThis.errors.length === 6"));
        CHECK(f.eval("JSON.stringify(errors)").asString()
              == R"x(["registerFont(): family must be a non-empty string, got ''",)x"
                 R"x("registerFont(): source must be a bundled font (import font from './font.ttf'), got 3",)x"
                 R"x("registerFont(): weight must be a weight from 1 to 1000, 'normal' or 'bold', got 0",)x"
                 R"x("registerFont(): style must be 'normal' or 'italic', got 'oblique'",)x"
                 R"x("registerFont(): 'halves.png' is not a bundled font (TrueType or OpenType)",)x"
                 R"x("registerFont(): 'nope.ttf' is not a bundled font (TrueType or OpenType)"])x");
    }

    TEST_CASE("draws bundled images, sized by their pixels unless styled")
    {
        RenderFixture f;
        f.run(std::string(imports) + R"(
            const natural = createImage('halves.png');
            const stretched = createImage('halves.png', { width: 40, height: 20, resizeMode: 'stretch' });
            const missing = createImage('nope.png');
            root.style = { alignItems: 'flex-start' };
            for (const node of [natural, stretched, missing]) root.appendChild(node);
            globalThis.result = JSON.stringify([natural.layout, stretched.layout.y, missing.layout.height]);
        )");
        CHECK(f.eval("result").asString() == R"([{"x":0,"y":0,"width":4,"height":2},2,0])");
        f.render();
        CHECK(isRed(f.at(5, 10)));
        CHECK(isBlue(f.at(35, 10)));
    }

    TEST_CASE("contain and cover keep the image's aspect ratio")
    {
        RenderFixture f;
        f.run(std::string(imports) + R"(
            root.appendChild(createImage('halves.png', { position: 'absolute', left: 0, top: 0, width: 40,
                                                          height: 40, resizeMode: 'contain' }));
            root.appendChild(createImage('halves.png', { position: 'absolute', left: 50, top: 0, width: 40,
                                                          height: 40, resizeMode: 'cover' }));
        )");
        f.render();
        CHECK(isClear(f.at(20, 5))); // contain: 40×20, centered vertically
        CHECK(isRed(f.at(5, 20)));
        CHECK(isRed(f.at(55, 5))); // cover: 80×40, centered: the middle shows
        CHECK(isBlue(f.at(85, 35)));
    }

    TEST_CASE("PNG JPEG and WebP continue through the shared Image drawing path")
    {
        for (const auto* source : { "halves.png", "solid.jpg", "solid.webp" })
        {
            RenderFixture f;
            f.run(std::string(imports) + "root.appendChild(createImage('" + source
                  + "', { width: 40, height: 20, resizeMode: 'stretch' }));");
            f.render();
            CHECK(isRed(f.at(5, 10)));
        }
    }

    TEST_CASE("SVG Image viewBox uses the placed viewport as browsers do, including stretch")
    {
        for (const auto* mode : { "contain", "cover", "stretch", "center" })
        {
            RenderFixture f;
            f.run(std::string(imports)
                  + "root.appendChild(createImage('viewport.svg', { width: 100, height: 100, "
                    "resizeMode: '"
                  + mode + "' }));");
            f.render();
            CHECK(isRed(f.at(50, 50)));
            CHECK(isClear(f.at(5, 50)));
            const bool expanded = std::string_view(mode) == "cover" || std::string_view(mode) == "stretch";
            CHECK(isRed(f.at(15, 50)) == expanded);
            CHECK(isRed(f.at(50, 15)) == expanded);
            CHECK(isRed(f.at(35, 50)));
        }
    }

    TEST_CASE("SVG center resize mode keeps its natural size and centers without enlarging")
    {
        RenderFixture f;
        f.run(std::string(imports) + R"(
            root.appendChild(createImage('halves.svg', { width: 40, height: 40, resizeMode: 'center' }));
        )");
        f.render();
        CHECK(isClear(f.at(10, 20)));
        CHECK(isRed(f.at(19, 20)));
        CHECK(isBlue(f.at(21, 20)));
        CHECK(isClear(f.at(20, 10)));
    }

    TEST_CASE("SVG images follow Image sizing, clipping, transforms and source replacement at every scale")
    {
        for (const float scale : { 0.5f, 1.0f, 1.5f, 2.0f, 3.0f, 4.0f })
        {
            RenderFixture f(100, 100, scale);
            f.run(std::string(imports) + R"(
                root.appendChild(createImage('halves.svg', { position: 'absolute', left: 0, top: 0,
                    width: 40, height: 40, resizeMode: 'contain' }));
                root.appendChild(createImage('halves.svg', { position: 'absolute', left: 50, top: 0,
                    width: 40, height: 40, resizeMode: 'cover', borderRadius: 10 }));
                const parent = createView({ position: 'absolute', left: 10, top: 50, width: 40, height: 30,
                    overflow: 'hidden', transform: [{ translateX: 5 }] });
                globalThis.vector = createImage('halves.svg', { width: 60, height: 30,
                    resizeMode: 'stretch', opacity: 0.5 });
                parent.appendChild(vector); root.appendChild(parent);
            )");
            f.render();
            const auto pixel = [&](float x, float y)
            { return f.at(static_cast<int>(x * scale), static_cast<int>(y * scale)); };
            CHECK(isClear(pixel(20, 5)));
            CHECK(isRed(pixel(5, 20)));
            CHECK(isBlue(pixel(35, 20)));
            CHECK(isRed(pixel(55, 15)));
            CHECK(isBlue(pixel(85, 25)));
            CHECK(isClear(pixel(50, 0)));
            CHECK(isClear(pixel(12, 60)));
            CHECK(pixel(25, 60).r > 240);
            CHECK(pixel(25, 60).a >= 127);
            CHECK(pixel(25, 60).a <= 128);
            CHECK(isClear(pixel(60, 60)));
            f.run("globalThis.vector.source = 'halves.png';");
            f.render();
            CHECK(pixel(25, 60).r > 240);
            f.run("globalThis.vector.source = 'invalid.svg';");
            f.render();
            CHECK(isClear(pixel(25, 60)));
        }
    }

    TEST_CASE("an image drawn much smaller averages its pixels rather than skipping them")
    {
        // stripes.png: 64×8, every fourth column white, the rest black. Drawn
        // four times smaller, each pixel covers one white column in four: a
        // quarter grey. Sampled without mipmaps, it would hit only black ones.
        RenderFixture f(16, 2);
        f.run(std::string(imports) + R"(
            root.appendChild(createImage('stripes.png', { width: 16, height: 2, resizeMode: 'stretch' }));
        )");
        f.render();
        for (int x = 1; x < 15; ++x)
        {
            const Pixel p = f.at(x, 1);
            CHECK_MESSAGE((p.r > 40 && p.r < 100), "pixel " << x << " is " << p.r << ", not a quarter grey");
        }
    }

    TEST_CASE("zIndex draws siblings in stacking order, as they are hit")
    {
        RenderFixture f;
        f.run(std::string(imports) + R"(
            const box = (color, zIndex) =>
              createView({ position: 'absolute', left: 0, top: 0, width: 50, height: 50, backgroundColor: color, zIndex });
            globalThis.red = box('red', 1);
            globalThis.blue = box('blue', 0);
            root.appendChild(red);
            root.appendChild(blue);
        )");
        f.render();
        CHECK(isRed(f.at(25, 25)));
        CHECK(f.host.surface().hitTest({ 25, 25 }) != f.host.surface().root().id());
        f.run(std::string(imports) + "blue.style = { ...blue.style, zIndex: 1 };");
        f.render();
        CHECK(isBlue(f.at(25, 25)));
        // A child's zIndex stays inside its parent's place among siblings.
        f.run(std::string(imports) + R"(
            red.appendChild(createView({ width: 20, height: 20, backgroundColor: 'red', zIndex: 99 }));
            blue.style = { ...blue.style, zIndex: 2 };
        )");
        f.render();
        CHECK(isBlue(f.at(10, 10)));
    }

    TEST_CASE("the overlay draws over all of the content, and clips inside itself")
    {
        RenderFixture f;
        f.run(std::string(imports) + R"(
            import { overlayRoot } from 'soundor:ui';
            const content = createView({ position: 'absolute', left: 0, top: 0, width: 100, height: 100,
                                         backgroundColor: 'red', zIndex: 2147483647 });
            root.appendChild(content);
            const clip = createView({ position: 'absolute', left: 0, top: 0, width: 50, height: 50, overflow: 'hidden' });
            clip.appendChild(createView({ width: 100, height: 100, backgroundColor: 'blue' }));
            overlayRoot.appendChild(clip);
        )");
        f.render();
        CHECK(isBlue(f.at(25, 25)));
        CHECK(isRed(f.at(75, 75)));
    }

    TEST_CASE("scroll views clip and offset their content")
    {
        RenderFixture f;
        f.run(std::string(imports) + R"(
            const scroller = createView({ overflow: 'scroll', position: 'absolute', left: 0, top: 0, width: 50, height: 50 });
            scroller.appendChild(createView({ height: 50, backgroundColor: 'red' }));
            scroller.appendChild(createView({ height: 50, backgroundColor: 'blue' }));
            root.appendChild(scroller);
            globalThis.scroller = scroller;
        )");
        f.render();
        CHECK(isRed(f.at(10, 40)));
        CHECK(isClear(f.at(10, 60)));
        f.run(std::string(imports) + "scroller.scrollTop = 40; globalThis.result = scroller.scrollTop;");
        f.render();
        CHECK(isBlue(f.at(10, 20)));
        CHECK(isRed(f.at(10, 5)));
        // Clamped to the content.
        CHECK(f.run(std::string(imports)
                    + "scroller.scrollTop = 1e6; globalThis.result = [scroller.scrollTop, "
                      "scroller.scrollHeight].join();")
                  .asString()
              == "50,100");
    }

    TEST_CASE("a scroll view says how much shows, and can leave out its indicators")
    {
        RenderFixture f;
        f.run(std::string(imports) + R"(
            const scroller = createView({ overflow: 'scroll', position: 'absolute', left: 0, top: 0, width: 100, height: 100 });
            scroller.appendChild(createView({ height: 400, flexShrink: 0 }));
            root.appendChild(scroller);
            globalThis.scroller = scroller;
        )");
        CHECK(f.run(std::string(imports)
                    + "globalThis.result = [scroller.clientWidth, scroller.clientHeight, "
                      "scroller.scrollHeight].join();")
                  .asString()
              == "100,100,400");
        const auto indicator = [&] { return ! isClear(f.at(96, 20)); };
        f.render();
        CHECK(indicator());
        CHECK(f.run(std::string(imports)
                    + "scroller.scrollIndicators = false; globalThis.result = String(scroller.scrollIndicators);")
                  .asString()
              == "false");
        f.render();
        CHECK_FALSE(indicator());
        // It scrolls the same.
        CHECK(f.run(std::string(imports) + "scroller.scrollTop = 50; globalThis.result = String(scroller.scrollTop);")
                  .asString()
              == "50");
        f.run(std::string(imports) + "scroller.scrollIndicators = true;");
        f.render();
        CHECK(indicator());
    }

    TEST_CASE("a scroll view shows no indicator for what rounding to device pixels leaves over")
    {
        // Whether a 100 wide scroll view shows a bar, and whether a mouse at
        // its edge finds one to take: always the same.
        const auto shows = [](float scale, const std::string& height, const std::string& content, float top = 0)
        {
            RenderFixture f(100, 140, scale);
            f.run(std::string(imports) + "root.style = { paddingTop: " + std::to_string(top) + " };"
                  + "const scroller = createView({ overflow: 'scroll', width: 100, " + height + " });"
                  + "scroller.appendChild(createView({ flexShrink: 0, height: " + content + " }));"
                  + "root.appendChild(scroller); globalThis.scroller = scroller;");
            f.render();
            const int right = static_cast<int>(100 * scale);
            const bool drawn = f.countWhere(right - static_cast<int>(12 * scale), 0, right,
                                            static_cast<int>(140 * scale), [](const Pixel& p) { return ! isClear(p); })
                               > 0;
            ui::Surface& surface = f.host.surface();
            ui::PointerInput input;
            input.position = { 97, top + 20 };
            surface.pointer(input);
            const bool held = surface.root().children()[0]->scrollbarGrown(true);
            CAPTURE(scale);
            CAPTURE(top);
            CHECK(drawn == held);
            return drawn;
        };
        // One device pixel over is rounding's; two are something to scroll.
        CHECK_FALSE(shows(1, "height: 50", "51"));
        CHECK(shows(1, "height: 50", "52"));
        CHECK_FALSE(shows(2, "height: 50", "50.5"));
        CHECK(shows(2, "height: 50", "51"));
        CHECK_FALSE(shows(0.75f, "height: 40", "41.3333"));
        CHECK(shows(0.75f, "height: 40", "44"));
        // As high as its content, wherever the grid falls.
        for (const float scale : { 0.75f, 1.0f, 1.25f, 1.33f, 1.5f, 2.0f })
            for (const float top : { 0.0f, 0.2f, 0.37f, 0.5f, 0.81f })
            {
                CHECK_FALSE(shows(scale, "maxHeight: 120", "60.49", top));
                CHECK(shows(scale, "height: 60.49", "66", top));
            }
    }

    TEST_CASE("a view draws an indicator only for an axis its style scrolls")
    {
        RenderFixture f;
        f.run(std::string(imports) + R"(
            const scroller = createView({ overflowY: 'scroll', position: 'absolute', left: 0, top: 0, width: 100, height: 100 });
            scroller.appendChild(createView({ width: 300, height: 400, flexShrink: 0 }));
            root.appendChild(scroller);
        )");
        f.render();
        // The vertical one at the right edge; none along the bottom, wider
        // though its content is.
        CHECK_FALSE(isClear(f.at(96, 20)));
        CHECK(isClear(f.at(20, 96)));
    }

    TEST_CASE("a mouse near a scroll view's edge shows a track, and a bar grown and pressed")
    {
        RenderFixture f;
        f.run(std::string(imports) + R"(
            const scroller = createView({ overflow: 'scroll', position: 'absolute', left: 0, top: 0, width: 100, height: 100 });
            scroller.appendChild(createView({ height: 400, flexShrink: 0 }));
            root.appendChild(scroller);
        )");
        ui::Surface& surface = f.host.surface();
        const auto alpha = [&](int x, int y) { return f.at(x, y).a; };
        ui::PointerInput input;
        input.position = { 95, 60 };
        f.render();
        // At rest: a 3 thick bar, no track, nothing at the bar's grown width.
        const auto rest = alpha(96, 10);
        CHECK(rest > 0);
        CHECK(alpha(91, 10) == 0);
        CHECK(alpha(90, 60) == 0);
        surface.pointer(input);
        f.render();
        const auto grown = alpha(96, 10);
        CHECK(grown > rest);
        CHECK(alpha(91, 10) > 0);  // the bar, 8 thick
        CHECK(alpha(90, 60) > 0);  // the track, 12 thick, beside and below the bar
        CHECK(alpha(87, 60) == 0); // and no more
        CHECK(alpha(90, 60) < grown);
        input.position = { 95, 10 };
        input.phase = ui::PointerInput::Phase::Down;
        input.button = 0;
        input.buttons = 1;
        surface.pointer(input);
        f.render();
        CHECK(alpha(96, 10) > grown);
        input.phase = ui::PointerInput::Phase::Up;
        input.buttons = 0;
        surface.pointer(input);
        f.render();
        CHECK(alpha(96, 10) == grown);
    }

    TEST_CASE("an input given its value before layout still shows it")
    {
        RenderFixture f(200, 40);
        f.run(R"(
            import { root, createTextInput } from 'soundor:ui';
            const input = createTextInput({ value: 'Preset one', style: { width: 180, fontSize: 16 } });
            root.appendChild(input);
        )");
        f.render();
        CHECK(f.countWhere(0, 0, 100, 30, isDark) > 30);
    }

    TEST_CASE("reports when it needs drawing again")
    {
        RenderFixture f;
        CHECK(f.host.needsRender());
        CHECK_FALSE(f.host.needsRender());
        f.run(std::string(imports)
              + "root.appendChild(createView({ width: 10, height: 10, backgroundColor: 'red' }));");
        CHECK(f.host.needsRender());
        CHECK_FALSE(f.host.needsRender());
    }
}
