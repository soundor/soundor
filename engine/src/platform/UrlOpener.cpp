#include "platform/UrlOpener.h"

#include "platform/ModuleResources.h"
#include "platform/WorkerThread.h"

#include <soundor/platform/Platform.h>

#include <array>
#include <cstddef>
#include <memory>
#include <mutex>
#include <optional>
#include <string>
#include <string_view>
#include <utility>

namespace soundor::inline SOUNDOR_ABI_NAMESPACE::platform
{
    namespace
    {
        // The module's thread for the system's calls, which may wait (a
        // portal, the shell): never the UI thread. Never destroyed:
        // releaseModuleResources() ends it, once every call posted has run.
        struct OpenWorker
        {
            std::mutex mutex;
            std::unique_ptr<WorkerThread> thread;
        };

        OpenWorker& openWorkerHolder()
        {
            static auto* const shared = new OpenWorker(); // NOLINT(cppcoreguidelines-owning-memory)
            return *shared;
        }

        void post(std::function<void()> job)
        {
            OpenWorker& holder = openWorkerHolder();
            const std::scoped_lock lock(holder.mutex);
            if (holder.thread == nullptr)
            {
                holder.thread = std::make_unique<WorkerThread>("soundor-open");
                releaseWithModule(
                    []
                    {
                        std::unique_ptr<WorkerThread> ended;
                        {
                            OpenWorker& kept = openWorkerHolder();
                            const std::scoped_lock released(kept.mutex);
                            ended = std::move(kept.thread);
                        }
                    });
            }
            holder.thread->post(std::move(job));
        }

        class SystemUrlOpener final : public UrlOpener
        {
        public:
            void open(std::string url, Completion complete) override
            {
                if (! isOpenableUrl(url))
                {
                    complete("only http:, https: and mailto: URLs can be opened");
                    return;
                }
                post([url = std::move(url), complete = std::move(complete)] { complete(openWithSystem(url)); });
            }
        };
    } // namespace

    bool isOpenableUrl(std::string_view url) noexcept
    {
        constexpr std::array<std::string_view, 3> schemes { "http:", "https:", "mailto:" };
        for (const std::string_view scheme : schemes)
        {
            if (url.size() < scheme.size())
                continue;
            bool same = true;
            for (std::size_t i = 0; i < scheme.size() && same; ++i)
            {
                char c = url[i];
                if (c >= 'A' && c <= 'Z')
                    c = static_cast<char>(c - 'A' + 'a');
                same = c == scheme[i];
            }
            if (same)
                return true;
        }
        return false;
    }

#if ! defined(__APPLE__) && ! defined(_WIN32) && ! defined(__linux__)
    std::optional<std::string> openWithSystem(const std::string&)
    {
        return "this system cannot open URLs";
    }
#endif

    std::shared_ptr<UrlOpener> systemUrlOpener()
    {
        return std::make_shared<SystemUrlOpener>();
    }
} // namespace soundor::inline SOUNDOR_ABI_NAMESPACE::platform
