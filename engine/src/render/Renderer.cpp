#include "render/DrawingSurface.h"
#include "render/SkiaImages.h"
#include "render/SkiaText.h"
#include "render/VectorScene.h"

#include <soundor/ui/Renderer.h>
#if SOUNDOR_DEVTOOLS
    #include <chrono>
#endif

#include <include/codec/SkCodec.h>
#include <include/codec/SkJpegDecoder.h>
#include <include/codec/SkPngDecoder.h>
#include <include/codec/SkWebpDecoder.h>
#include <include/core/SkBlurTypes.h>
#include <include/core/SkCanvas.h>
#include <include/core/SkData.h>
#include <include/core/SkImage.h>
#include <include/core/SkImageInfo.h>
#include <include/core/SkMaskFilter.h>
#include <include/core/SkPaint.h>
#include <include/core/SkPixmap.h>
#include <include/core/SkRRect.h>

#include <algorithm>
#include <cmath>
#include <cstring>
#include <string>
#include <unordered_map>

namespace soundor::inline SOUNDOR_ABI_NAMESPACE::ui
{
    namespace
    {
        SkColor skColor(Color color)
        {
            return SkColorSetARGB(color.a, color.r, color.g, color.b);
        }

        SkRRect roundedRect(const SkRect& rect, const Corners& radii, const Edges<float>& inset = {})
        {
            const SkVector corners[4] = {
                { std::max(0.0f, radii.topLeft - inset.left), std::max(0.0f, radii.topLeft - inset.top) },
                { std::max(0.0f, radii.topRight - inset.right), std::max(0.0f, radii.topRight - inset.top) },
                { std::max(0.0f, radii.bottomRight - inset.right), std::max(0.0f, radii.bottomRight - inset.bottom) },
                { std::max(0.0f, radii.bottomLeft - inset.left), std::max(0.0f, radii.bottomLeft - inset.bottom) },
            };
            SkRRect rounded;
            rounded.setRectRadii(rect, corners);
            return rounded;
        }

        // `radii` for a rectangle grown by `by` on every side: rounded
        // corners grow (or shrink) with it, square ones stay square, as
        // CSS draws an outline.
        SkRRect grownRect(const SkRect& rect, const Corners& radii, float by)
        {
            const auto grow = [by](float radius) { return radius > 0 ? std::max(0.0f, radius + by) : 0.0f; };
            const SkVector corners[4] = {
                { grow(radii.topLeft), grow(radii.topLeft) },
                { grow(radii.topRight), grow(radii.topRight) },
                { grow(radii.bottomRight), grow(radii.bottomRight) },
                { grow(radii.bottomLeft), grow(radii.bottomLeft) },
            };
            SkRRect rounded;
            rounded.setRectRadii(rect.makeOutset(by, by), corners);
            return rounded;
        }

        // Where an image of `image` size goes inside `box`.
        SkRect placeImage(Size image, const SkRect& box, ResizeMode mode)
        {
            if (image.width <= 0 || image.height <= 0)
                return box;
            const float scaleX = box.width() / image.width;
            const float scaleY = box.height() / image.height;
            float scale = 1;
            switch (mode)
            {
                case ResizeMode::Stretch:
                    return box;
                case ResizeMode::Cover:
                    scale = std::max(scaleX, scaleY);
                    break;
                case ResizeMode::Contain:
                    scale = std::min(scaleX, scaleY);
                    break;
                case ResizeMode::Center:
                    scale = std::min({ 1.0f, scaleX, scaleY });
                    break;
            }
            const float width = image.width * scale;
            const float height = image.height * scale;
            return SkRect::MakeXYWH(box.centerX() - width / 2, box.centerY() - height / 2, width, height);
        }

        // BGRA on every platform (Skia's N32 is RGBA on Apple's), as Bitmap promises.
        std::unique_ptr<SkCanvas> canvasFor(const render::Bitmap& bitmap)
        {
            const SkImageInfo info =
                SkImageInfo::Make(bitmap.width, bitmap.height, kBGRA_8888_SkColorType, kPremul_SkAlphaType);
            return SkCanvas::MakeRasterDirect(info, bitmap.pixels, bitmap.rowBytes);
        }
    } // namespace

    struct Renderer::Impl
    {
        std::shared_ptr<render::SkiaTextEngine> text;
        std::shared_ptr<render::SkiaImages> images;
        Surface* surface = nullptr;
        double seconds = 0;
        const Layering* layering = nullptr;
        // Holes passed so far in this drawing, in paint order.
        int holesPassed = 0;

        // Whether what paints now belongs to the layer being drawn.
        [[nodiscard]] bool painting() const noexcept { return layering == nullptr || holesPassed == layering->segment; }
        [[nodiscard]] bool isHole(const Node& node) const noexcept
        {
            return layering != nullptr && (layering->subtrees || node.type() == NodeType::Canvas)
                   && std::ranges::find(layering->holes, node.id()) != layering->holes.end();
        }
        // Where part of a view is drawn before being copied in.
        render::RasterSurface scratch;
        std::shared_ptr<render::GaneshSurface> gpuScratch;

        void draw(SkCanvas& canvas);
        void drawNode(SkCanvas& canvas, const Node& node);
        void drawOutline(SkCanvas& canvas, const SkRect& box, const Style& style);
        // Shadows of one kind (outer or inset), last first: CSS paints the
        // first on top.
        static void drawShadows(SkCanvas& canvas, const SkRect& box, const Style& style, bool inset);
        void drawText(SkCanvas& canvas, const Node& node);
        void drawImage(SkCanvas& canvas, const Node& node, const SkRRect& outer);
        void drawSvg(SkCanvas& canvas, const Node& node, const SkRRect& outer) const;
        void drawInput(SkCanvas& canvas, const Node& node);
        void drawCanvas(SkCanvas& canvas, const Node& node, const SkRRect& outer);
        void drawScrollIndicators(SkCanvas& canvas, const Node& node) const;
    };

    Renderer::Renderer(AssetLoader assets) : impl(std::make_unique<Impl>())
    {
        impl->text = std::make_shared<render::SkiaTextEngine>(std::make_shared<render::Fonts>(assets));
        impl->images = std::make_shared<render::SkiaImages>(std::move(assets));
    }

    Renderer::~Renderer() = default;

    std::shared_ptr<TextEngine> Renderer::textEngine() const
    {
        return impl->text;
    }

    std::shared_ptr<ImageSource> Renderer::images() const
    {
        return impl->images;
    }

    bool Renderer::setGpuDevice(const std::shared_ptr<gpu::Device>& device)
    {
        impl->images->gpu = render::GaneshContext::create(device);
        return impl->images->gpu != nullptr;
    }

    bool Renderer::usesGpu(const gpu::Device* device) const
    {
        const auto& context = impl->images->gpu;
        if (! context || context->device() != device)
            return false;
        const auto current = context->makeCurrent();
        return current && context->healthy();
    }

    bool Renderer::prepare(render::DrawingSurface& target, int width, int height, const gpu::Device* device)
    {
        auto context = impl->images->gpu;
        if (context)
        {
            const auto current = context->makeCurrent();
            if (context->device() != device || ! current || ! context->healthy())
                context.reset();
        }
        return target.resize(width, height, context);
    }

    void Renderer::render(Surface& surface, render::DrawingSurface& target, double seconds, const render::Region* only,
                          const Layering* layering)
    {
        if (! target.gpu)
        {
            render(surface, target.raster.bitmap(), seconds, only, layering);
            return;
        }
        if (only && only->empty())
            return;
        auto& context = target.gpu->context();
        const auto current = context.makeCurrent();
        if (! current || ! context.healthy())
            return;
        surface.layout();
#if SOUNDOR_DEVTOOLS
        const bool profiling = surface.debugRecording();
        const auto rasterStarted =
            profiling ? std::chrono::steady_clock::now() : std::chrono::steady_clock::time_point {};
#endif
        impl->surface = &surface;
        impl->seconds = seconds;
        impl->layering = layering;
        if (! only)
        {
            auto& canvas = target.gpu->begin();
            canvas.save();
            canvas.clear(SK_ColorTRANSPARENT);
            impl->draw(canvas);
            canvas.restore();
        }
        else
        {
            const render::IntRect all { 0, 0, target.width(), target.height() };
            for (const auto& rect : only->rects())
            {
                const auto inside = rect.intersected(all);
                if (inside.empty())
                    continue;
                constexpr int margin = 4;
                const auto drawn = render::IntRect { inside.x - margin, inside.y - margin, inside.width + margin * 2,
                                                     inside.height + margin * 2 }
                                       .intersected(all);
                auto& scratch = impl->gpuScratch;
                if (! scratch || scratch->image()->width() != drawn.width || scratch->image()->height() != drawn.height
                    || scratch->image()->device() != context.device())
                    scratch = render::GaneshSurface::create(impl->images->gpu, drawn.width, drawn.height);
                if (! scratch)
                {
                    // Allocation failure: repaint this layer fully on the CPU.
                    target.gpu.reset();
                    target.raster.resize(all.width, all.height);
                    impl->surface = nullptr;
                    impl->layering = nullptr;
                    render(surface, target.raster.bitmap(), seconds, nullptr, layering);
                    return;
                }
                auto& canvas = scratch->begin();
                canvas.save();
                canvas.clear(SK_ColorTRANSPARENT);
                canvas.translate(static_cast<float>(-drawn.x), static_cast<float>(-drawn.y));
                impl->draw(canvas);
                canvas.restore();
                scratch->publish();
                auto& destination = target.gpu->begin();
                destination.save();
                destination.clipRect(SkRect::MakeXYWH(static_cast<float>(inside.x), static_cast<float>(inside.y),
                                                      static_cast<float>(inside.width),
                                                      static_cast<float>(inside.height)));
                SkPaint paint;
                paint.setBlendMode(SkBlendMode::kSrc);
                destination.drawImage(scratch->snapshot(), static_cast<float>(drawn.x), static_cast<float>(drawn.y),
                                      SkSamplingOptions(), &paint);
                destination.restore();
            }
        }
        target.gpu->publish();
        impl->surface = nullptr;
        impl->layering = nullptr;
#if SOUNDOR_DEVTOOLS
        // CPU submission time, not GPU completion time: never synchronize the
        // device merely to measure it.
        if (profiling)
            surface.debugRasterTime(static_cast<std::uint64_t>(
                std::chrono::duration_cast<std::chrono::nanoseconds>(std::chrono::steady_clock::now() - rasterStarted)
                    .count()));
#endif
    }

    void Renderer::render(Surface& surface, const render::Bitmap& target, double seconds, const render::Region* only,
                          const Layering* layering)
    {
        if (target.empty() || (only != nullptr && only->empty()))
            return;
        surface.layout();
#if SOUNDOR_DEVTOOLS
        const bool profiling = surface.debugRecording();
        const auto rasterStarted =
            profiling ? std::chrono::steady_clock::now() : std::chrono::steady_clock::time_point {};
#endif
        impl->surface = &surface;
        impl->seconds = seconds;
        impl->layering = layering;
        if (only == nullptr)
        {
            if (const auto canvas = canvasFor(target))
            {
                canvas->clear(SK_ColorTRANSPARENT);
                impl->draw(*canvas);
            }
        }
        else
        {
            // Each rectangle is drawn apart, with a margin, then copied in:
            // Skia draws what a clip cuts a little differently near the cut,
            // so the cut must fall where nothing is kept.
            constexpr int margin = 4;
            const render::IntRect all { 0, 0, target.width, target.height };
            for (const render::IntRect& rect : only->rects())
            {
                const render::IntRect inside = rect.intersected(all);
                if (inside.empty())
                    continue;
                const render::IntRect drawn = render::IntRect { inside.x - margin, inside.y - margin,
                                                                inside.width + margin * 2, inside.height + margin * 2 }
                                                  .intersected(all);
                impl->scratch.resize(drawn.width, drawn.height);
                const render::Bitmap scratch = impl->scratch.bitmap();
                std::memset(scratch.pixels, 0, scratch.rowBytes * static_cast<std::size_t>(scratch.height));
                if (const auto canvas = canvasFor(scratch))
                {
                    canvas->translate(static_cast<float>(-drawn.x), static_cast<float>(-drawn.y));
                    impl->draw(*canvas);
                }
                for (int y = inside.y; y < inside.bottom(); ++y)
                    std::memcpy(static_cast<std::uint8_t*>(target.pixels)
                                    + static_cast<std::size_t>(y) * target.rowBytes
                                    + static_cast<std::size_t>(inside.x) * 4,
                                static_cast<const std::uint8_t*>(scratch.pixels)
                                    + static_cast<std::size_t>(y - drawn.y) * scratch.rowBytes
                                    + static_cast<std::size_t>(inside.x - drawn.x) * 4,
                                static_cast<std::size_t>(inside.width) * 4);
            }
        }
        impl->surface = nullptr;
        impl->layering = nullptr;
#if SOUNDOR_DEVTOOLS
        if (profiling)
            surface.debugRasterTime(static_cast<std::uint64_t>(
                std::chrono::duration_cast<std::chrono::nanoseconds>(std::chrono::steady_clock::now() - rasterStarted)
                    .count()));
#endif
    }

    void Renderer::Impl::draw(SkCanvas& canvas)
    {
        holesPassed = 0;
        canvas.scale(surface->scale(), surface->scale());
        if (layering != nullptr && layering->root != noNode)
        {
            canvas.translate(-layering->originX, -layering->originY);
            drawNode(canvas, *surface->find(layering->root));
            return;
        }
        // The overlay over all of the content, whatever their zIndex.
        drawNode(canvas, surface->root());
        drawNode(canvas, surface->overlay());
    }

#if SOUNDOR_DEVTOOLS
    void Renderer::renderHighlights(Surface& surface, std::span<const NodeId> ids, const render::Bitmap& target)
    {
        auto canvas = canvasFor(target);
        if (! canvas)
            return;
        canvas->clear(SK_ColorTRANSPARENT);
        surface.layout();
        const float scale = surface.scale();
        const auto setTransform = [&](const render::Transform& value)
        {
            canvas->setMatrix(SkMatrix::MakeAll(scale * value.a, scale * value.c, scale * value.e, scale * value.b,
                                                scale * value.d, scale * value.f, 0, 0, 1));
        };
        const auto draw = [&](NodeId id)
        {
            const auto* node = surface.find(id);
            if (! node || ! surface.isConnected(id) || node->presentedStyle().display == Display::None)
                return;
            for (auto* parent = node->parent(); parent; parent = parent->parent())
            {
                const auto& style = parent->presentedStyle();
                if (style.display == Display::None)
                    return;
                if (! style.clips())
                    continue;
                setTransform(surface.visualTransform(parent->id()));
                const auto frame = parent->frame();
                const auto border = style.borderWidth;
                const auto box =
                    SkRect::MakeXYWH(border.left, border.top, std::max(0.0f, frame.width - border.left - border.right),
                                     std::max(0.0f, frame.height - border.top - border.bottom));
                canvas->clipRRect(roundedRect(box, style.borderRadius, border), true);
            }
            setTransform(surface.visualTransform(id));
            const auto frame = node->frame();
            const auto box = SkRect::MakeWH(frame.width, frame.height);
            SkPaint paint;
            paint.setAntiAlias(true);
            paint.setColor(SkColorSetARGB(48, 50, 145, 255));
            canvas->drawRect(box, paint);
            paint.setColor(SkColorSetARGB(230, 50, 145, 255));
            paint.setStyle(SkPaint::kStroke_Style);
            paint.setStrokeWidth(2);
            canvas->drawRect(box, paint);
        };
        // Each node with its own clips.
        for (const auto id : ids)
        {
            canvas->save();
            draw(id);
            canvas->restore();
        }
    }
#endif

    void Renderer::Impl::drawNode(SkCanvas& canvas, const Node& node)
    {
        if (layering != nullptr && layering->subtrees && node.id() != layering->root && isHole(node))
        {
            ++holesPassed;
            return;
        }
        const Style& style = node.presentedStyle();
        const bool localRoot = layering != nullptr && node.id() == layering->root;
        const float opacity = localRoot ? 1 : style.opacity;
        if (style.display == Display::None || opacity <= 0)
            return;
        const Rect frame = node.frame();
        canvas.save();
        if (! localRoot)
            canvas.translate(frame.x, frame.y);
        const render::Transform transform =
            localRoot ? render::Transform {} : style.transform.transform(frame.width, frame.height);
        canvas.concat(
            SkMatrix::MakeAll(transform.a, transform.c, transform.e, transform.b, transform.d, transform.f, 0, 0, 1));
        const SkRect box = SkRect::MakeWH(frame.width, frame.height);
        const Edges<float>& border = style.borderWidth;
        const bool bordered =
            (border.top > 0 || border.right > 0 || border.bottom > 0 || border.left > 0) && style.borderColor.visible();
        const bool outlined = style.outlined();
        const bool shadowed = style.shadowed();
        // Opacity applies to the node and everything in it as one picture,
        // drawn into a layer. A view that paints a single shape (its
        // background: no border or outline, nothing in it) looks the same
        // with the opacity in its paint, without a layer. A leaf that paints
        // only inside its box gets a layer of that size; others, one the
        // size of what is drawn.
        const bool leaf = node.children().empty();
        const bool singleShape =
            opacity < 1 && leaf && ! bordered && ! outlined && ! shadowed && node.type() == NodeType::View;
        const bool layered = opacity < 1 && ! singleShape;
        if (layered)
        {
            const bool insideBox = leaf && ! style.overflowsInk()
                                   && (node.type() == NodeType::View || node.type() == NodeType::Image
                                       || node.type() == NodeType::Canvas || node.type() == NodeType::Svg);
            canvas.saveLayerAlphaf(insideBox ? &box : nullptr, opacity);
        }

        const SkRRect outer = roundedRect(box, style.borderRadius);
        if (shadowed && painting())
            drawShadows(canvas, box, style, false);
        if (style.backgroundColor.visible() && painting())
        {
            SkColor4f color = SkColor4f::FromColor(skColor(style.backgroundColor));
            if (singleShape)
                color.fA *= opacity;
            SkPaint paint(color);
            paint.setAntiAlias(true);
            canvas.drawRRect(outer, paint);
        }
        // Inset shadows: over the background, under what is inside and the
        // border.
        if (shadowed && painting())
            drawShadows(canvas, box, style, true);

        // Shown elsewhere: everything after it is in the next layer.
        if (isHole(node))
            ++holesPassed;
        else if (painting())
            switch (node.type())
            {
                case NodeType::Text:
                    drawText(canvas, node);
                    break;
                case NodeType::Image:
                    drawImage(canvas, node, outer);
                    break;
                case NodeType::Input:
                    drawInput(canvas, node);
                    break;
                case NodeType::Canvas:
                    drawCanvas(canvas, node, outer);
                    break;
                case NodeType::Svg:
                    drawSvg(canvas, node, outer);
                    break;
                case NodeType::View:
                    break;
            }

        if (! node.children().empty())
        {
            canvas.save();
            if (style.clips())
            {
                const SkRect inner =
                    SkRect::MakeLTRB(border.left, border.top, frame.width - border.right, frame.height - border.bottom);
                canvas.clipRRect(roundedRect(inner, style.borderRadius, border), true);
            }
            canvas.translate(-node.scrollOffset().x, -node.scrollOffset().y);
            for (const Node* child : node.stackedChildren())
                drawNode(canvas, *child);
            canvas.restore();
        }
        if (node.scrolls() && node.scrollIndicators() && painting())
            drawScrollIndicators(canvas, node);

        if (bordered && painting())
        {
            const SkRect inner =
                SkRect::MakeLTRB(border.left, border.top, frame.width - border.right, frame.height - border.bottom);
            SkPaint paint(SkColor4f::FromColor(skColor(style.borderColor)));
            paint.setAntiAlias(true);
            if (inner.isEmpty())
                canvas.drawRRect(outer, paint);
            else
                canvas.drawDRRect(outer, roundedRect(inner, style.borderRadius, border), paint);
        }

        if (outlined && painting())
            drawOutline(canvas, box, style);

        if (layered)
            canvas.restore();
        canvas.restore();
    }

    void Renderer::Impl::drawOutline(SkCanvas& canvas, const SkRect& box, const Style& style)
    {
        const SkRRect outer = grownRect(box, style.borderRadius, style.outlineOffset + style.outlineWidth);
        if (outer.isEmpty())
            return;
        SkPaint paint(SkColor4f::FromColor(skColor(style.outlineColor)));
        paint.setAntiAlias(true);
        const SkRRect inner = grownRect(box, style.borderRadius, style.outlineOffset);
        if (inner.isEmpty())
            canvas.drawRRect(outer, paint);
        else
            canvas.drawDRRect(outer, inner, paint);
    }

    void Renderer::Impl::drawShadows(SkCanvas& canvas, const SkRect& box, const Style& style, bool inset)
    {
        const Edges<float>& border = style.borderWidth;
        const SkRRect borderBox = roundedRect(box, style.borderRadius);
        const SkRect padding =
            SkRect::MakeLTRB(border.left, border.top, box.width() - border.right, box.height() - border.bottom);
        const SkRRect paddingBox = roundedRect(padding, style.borderRadius, border);
        for (auto shadow = style.boxShadow.rbegin(); shadow != style.boxShadow.rend(); ++shadow)
        {
            if (shadow->inset != inset || ! shadow->visible())
                continue;
            SkPaint paint(SkColor4f::FromColor(skColor(shadow->color)));
            paint.setAntiAlias(true);
            if (shadow->blur > 0)
                paint.setMaskFilter(SkMaskFilter::MakeBlur(kNormal_SkBlurStyle, shadow->blur / 2));
            canvas.save();
            // The box's shape grown by the spread (shrunk, inside), its
            // round corners with it, square ones staying square.
            if (! inset)
            {
                // Outside the border box only: CSS draws no shadow under the
                // box, even a translucent one. An opaque background covers
                // it anyway, and without the clip its antialiased edge has
                // no seam of the shadow showing through (as in Chromium).
                SkRRect shape = borderBox;
                shape.outset(shadow->spread, shadow->spread);
                shape.offset(shadow->offsetX, shadow->offsetY);
                if (style.backgroundColor.a != 255)
                    canvas.clipRRect(borderBox, SkClipOp::kDifference, true);
                if (! shape.isEmpty())
                    canvas.drawRRect(shape, paint);
            }
            else if (! paddingBox.isEmpty())
            {
                // Inside the padding box: everything around the padding box,
                // shrunk by the spread and moved, blurred into it.
                canvas.clipRRect(paddingBox, true);
                SkRRect hole = paddingBox;
                hole.inset(shadow->spread, shadow->spread);
                hole.offset(shadow->offsetX, shadow->offsetY);
                const float reach = shadow->blurReach() + std::abs(shadow->offsetX) + std::abs(shadow->offsetY)
                                    + std::abs(shadow->spread) + 1;
                const SkRRect around = SkRRect::MakeRect(padding.makeOutset(reach, reach));
                if (hole.isEmpty())
                    canvas.drawRRect(around, paint);
                else
                    canvas.drawDRRect(around, hole, paint);
            }
            canvas.restore();
        }
    }

    void Renderer::Impl::drawText(SkCanvas& canvas, const Node& node)
    {
        const TextStyle& style = node.style().text;
        const Rect content = node.contentBox();
        SkPaint paint(SkColor4f::FromColor(skColor(style.color)));
        paint.setAntiAlias(true);
        for (const TextLine& line : surface->textLayout(node.id()).lines)
        {
            float x = content.x;
            if (style.textAlign == TextAlign::Center)
                x += (content.width - line.width) / 2;
            else if (style.textAlign == TextAlign::Right)
                x += content.width - line.width;
            const std::string_view shown = std::string_view(node.text()).substr(line.begin, line.end - line.begin);
            // With the ellipsis in one run, as it was measured.
            const std::string cut = line.ellipsis ? std::string(shown).append(ellipsis) : std::string();
            text->draw(canvas, line.ellipsis ? cut : shown, style, x, content.y + line.baseline, paint);
        }
    }

    void Renderer::Impl::drawImage(SkCanvas& canvas, const Node& node, const SkRRect& outer)
    {
        const auto* image = images->load(node.source());
        if (image == nullptr)
            return;
        const Rect content = node.contentBox();
        const SkRect box = SkRect::MakeXYWH(content.x, content.y, content.width, content.height);
        const SkRect placed = placeImage(image->size, box, node.style().resizeMode);
        canvas.save();
        canvas.clipRRect(outer, true);
        canvas.clipRect(box, true);
        images->draw(canvas, *image, placed);
        canvas.restore();
    }

    void Renderer::Impl::drawSvg(SkCanvas& canvas, const Node& node, const SkRRect& outer) const
    {
        if (! node.vectorScene)
            return;
        const auto content = node.contentBox();
        const auto box = SkRect::MakeXYWH(content.x, content.y, content.width, content.height);
        canvas.save();
        canvas.clipRRect(outer, true);
        if (! box.isEmpty() && ! canvas.quickReject(box))
        {
            ++surface->counted.svgDraws;
            node.vectorScene->draw(canvas, box);
        }
        canvas.restore();
    }

    void Renderer::Impl::drawCanvas(SkCanvas& canvas, const Node& node, const SkRRect& outer)
    {
        const auto image = render::canvasImage(*node.canvas(), canvas.recordingContext() != nullptr);
        if (image == nullptr)
            return;
        const Rect content = node.contentBox();
        canvas.save();
        canvas.clipRRect(outer, true);
        // Stretched over the content box, like an HTML canvas.
        canvas.drawImageRect(image, SkRect::MakeXYWH(content.x, content.y, content.width, content.height),
                             SkSamplingOptions(SkFilterMode::kLinear, SkMipmapMode::kNone));
        canvas.restore();
    }

    void Renderer::Impl::drawInput(SkCanvas& canvas, const Node& node)
    {
        const TextStyle& style = node.style().text;
        const Rect content = node.contentBox();
        const TextLayout& layout = surface->textLayout(node.id());
        const float lineHeight = layout.lines.empty() ? style.fontSize * 1.2f : layout.lines.front().height;
        const float top = content.y + (content.height - lineHeight) / 2;
        const float baseline = top + (layout.lines.empty() ? style.fontSize : layout.lines.front().baseline);
        const float x = content.x - node.scrollOffset().x;
        const bool focused = surface->focused() == node.id();

        canvas.save();
        canvas.clipRect(SkRect::MakeXYWH(content.x, content.y, content.width, content.height), true);
        const std::string& value = node.text();
        if (value.empty())
        {
            Color faded = style.color;
            faded.a = static_cast<std::uint8_t>(faded.a * 2 / 5);
            SkPaint paint(SkColor4f::FromColor(skColor(faded)));
            paint.setAntiAlias(true);
            text->draw(canvas, node.placeholder(), style, content.x, baseline, paint);
        }
        const Selection& selection = node.selection();
        const auto offsetX = [&](std::size_t offset)
        { return x + text->advance(std::string_view(value).substr(0, offset), style); };
        if (focused && selection.start() != selection.end())
        {
            SkPaint highlight(SkColor4f::FromColor(SkColorSetARGB(90, 51, 144, 255)));
            canvas.drawRect(
                SkRect::MakeLTRB(offsetX(selection.start()), top, offsetX(selection.end()), top + lineHeight),
                highlight);
        }
        SkPaint paint(SkColor4f::FromColor(skColor(style.color)));
        paint.setAntiAlias(true);
        text->draw(canvas, value, style, x, baseline, paint);
        // The caret blinks: on for 530 ms, off for 530 ms.
        if (focused && selection.start() == selection.end() && std::fmod(seconds, 1.06) < 0.53)
            canvas.drawRect(SkRect::MakeXYWH(std::round(offsetX(selection.focus)), top, 1, lineHeight), paint);
        canvas.restore();
    }

    void Renderer::Impl::drawScrollIndicators(SkCanvas& canvas, const Node& node) const
    {
        const Size content = surface->contentSize(node.id());
        const Rect box = node.paddingBox();
        const Rect client = node.contentBox();
        const Point scroll = node.scrollOffset();
        const auto colored = [](unsigned alpha)
        {
            SkPaint paint(SkColor4f::FromColor(SkColorSetARGB(alpha, 128, 128, 128)));
            paint.setAntiAlias(true);
            return paint;
        };
        const SkPaint track = colored(31);
        const auto bar = [&](bool vertical) {
            return colored(node.scrollbarPressed(vertical) ? 230 : node.scrollbarGrown(vertical) ? 153 : 96);
        };
        const auto thick = [&](bool vertical)
        { return node.scrollbarGrown(vertical) ? scrollbar::grownThickness : scrollbar::thickness; };
        // Tracks first, for neither to draw over the other's bar. An axis its
        // style does not scroll has none, however far its content reaches.
        const Style& style = node.style();
        const bool down = style.scrollsY() && surface->overflows(content.height, client.height) && box.height > 0;
        const bool across = style.scrollsX() && surface->overflows(content.width, client.width) && box.width > 0;
        if (down && node.scrollbarGrown(true))
            canvas.drawRect(SkRect::MakeXYWH(box.x + box.width - scrollbar::trackThickness, box.y,
                                             scrollbar::trackThickness, box.height),
                            track);
        if (across && node.scrollbarGrown(false))
            canvas.drawRect(SkRect::MakeXYWH(box.x, box.y + box.height - scrollbar::trackThickness, box.width,
                                             scrollbar::trackThickness),
                            track);
        if (down)
        {
            const float thickness = thick(true);
            const float length =
                std::min(box.height, std::max(scrollbar::minLength, box.height * client.height / content.height));
            const float travel = box.height - length;
            const float at = box.y + travel * scroll.y / (content.height - client.height);
            canvas.drawRRect(SkRRect::MakeRectXY(SkRect::MakeXYWH(box.x + box.width - thickness - scrollbar::edgeGap,
                                                                  at, thickness, length),
                                                 thickness / 2, thickness / 2),
                             bar(true));
        }
        if (across)
        {
            const float thickness = thick(false);
            const float length =
                std::min(box.width, std::max(scrollbar::minLength, box.width * client.width / content.width));
            const float travel = box.width - length;
            const float at = box.x + travel * scroll.x / (content.width - client.width);
            canvas.drawRRect(
                SkRRect::MakeRectXY(
                    SkRect::MakeXYWH(at, box.y + box.height - thickness - scrollbar::edgeGap, length, thickness),
                    thickness / 2, thickness / 2),
                bar(false));
        }
    }
} // namespace soundor::inline SOUNDOR_ABI_NAMESPACE::ui
