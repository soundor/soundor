#include <soundor/history/StateHistory.h>

#include <doctest/doctest.h>

namespace
{
    using namespace soundor::history;
    struct Number final : Field
    {
        double value = 0;
        bool fail = false;
        int installed = 0;
        int notified = 0;
        explicit Number(std::string name)
        {
            id = std::move(name);
            label = id;
        }
        [[nodiscard]] Value read() const override { return value; }
        std::unique_ptr<Prepared> prepare(const Value& input) override
        {
            if (fail)
                throw std::runtime_error("prepare failed");
            struct Write final : Prepared
            {
                Number& field;
                double next;
                Write(Number& target, double value) : field(target), next(value) {}
                void install() noexcept override
                {
                    field.value = next;
                    ++field.installed;
                }
                void notify() noexcept override { ++field.notified; }
            };
            return std::make_unique<Write>(*this, std::get<double>(input));
        }
    };
} // namespace
TEST_CASE("History prepares every write before installing and preserves stacks after failed replay")
{
    StateHistory history;
    Number a("a"), b("b");
    history.registerField(a);
    history.registerField(b);
    b.fail = true;
    CHECK_THROWS(history.transaction("Fail",
                                     [&]
                                     {
                                         history.edit(a.id, []() -> Value { return 1.0; });
                                         history.edit(b.id, []() -> Value { return 2.0; });
                                         CHECK(std::get<double>(history.read(a.id)) == 1);
                                         CHECK(a.value == 0);
                                         CHECK(a.notified == 0);
                                     }));
    CHECK(a.installed == 0);
    CHECK(! history.canUndo());
    b.fail = false;
    history.transaction("Commit",
                        [&]
                        {
                            history.edit(a.id, []() -> Value { return 1.0; });
                            history.edit(b.id, []() -> Value { return 2.0; });
                        });
    CHECK(a.value == 1);
    CHECK(b.value == 2);
    b.fail = true;
    CHECK_THROWS(history.undo());
    CHECK(a.value == 1);
    CHECK(b.value == 2);
    CHECK(history.canUndo());
    CHECK(! history.canRedo());
    b.fail = false;
    history.undo();
    CHECK(a.value == 0);
    CHECK(b.value == 0);
    history.redo();
    CHECK(a.value == 1);
    CHECK(b.value == 2);
}
TEST_CASE("History retains first poisoned failure and ignores handled application errors")
{
    StateHistory history;
    Number a("a");
    history.registerField(a);
    CHECK_THROWS_AS(history.transaction("Outer",
                                        [&]
                                        {
                                            try
                                            {
                                                history.transaction("Inner", [] { throw std::runtime_error("first"); });
                                            }
                                            catch (const std::runtime_error& error)
                                            {
                                                CHECK(std::string(error.what()) == "first");
                                            }
                                            history.edit(a.id, []() -> Value { return 4.0; });
                                        }),
                    TransactionAbortedError);
    CHECK(a.value == 0);
    CHECK(! history.canUndo());
    history.transaction("Handled",
                        [&]
                        {
                            try
                            {
                                throw std::runtime_error("application");
                            }
                            catch (const std::runtime_error& error)
                            {
                                CHECK(std::string(error.what()) == "application");
                            }
                            history.edit(a.id, []() -> Value { return 2.0; });
                        });
    CHECK(a.value == 2);
    CHECK(history.canUndo());
}
TEST_CASE("History eviction and subscriptions distinguish entries from no-ops")
{
    StateHistory history(2);
    Number a("a");
    history.registerField(a);
    int events = 0;
    auto off = history.subscribe([&](const Status&) { ++events; });
    for (int n = 1; n <= 3; ++n)
        history.edit(a.id, [n]() -> Value { return static_cast<double>(n); }, Options(true));
    CHECK(events == 3);
    history.edit(a.id, []() -> Value { return 3.0; }, Options(true));
    CHECK(events == 3);
    history.undo();
    history.undo();
    CHECK(a.value == 1);
    CHECK(! history.canUndo());
    off();
    history.clear();
    CHECK(events == 5);
    StateHistory small(100, 1);
    Number b("b");
    small.registerField(b);
    small.edit(b.id, []() -> Value { return 1.0; }, Options(true));
    CHECK(! small.canUndo());
}
TEST_CASE("What waits for a commit runs once the outermost transaction is in place, or never")
{
    StateHistory history;
    Number a("a");
    history.registerField(a);
    std::vector<double> seen;
    const auto look = [&]
    {
        CHECK(! history.inTransaction());
        seen.push_back(a.value);
    };
    history.afterCommit(look);
    CHECK(seen == std::vector<double> { 0 });
    history.transaction("Outer",
                        [&]
                        {
                            history.transaction("Inner",
                                                [&]
                                                {
                                                    history.edit(a.id, []() -> Value { return 1.0; });
                                                    history.afterCommit(look);
                                                });
                            history.edit(a.id, []() -> Value { return 2.0; });
                            CHECK(seen.size() == 1);
                        });
    CHECK(seen == std::vector<double> { 0, 2 });
    CHECK_THROWS(history.transaction("Fails",
                                     [&]
                                     {
                                         history.afterCommit(look);
                                         throw std::runtime_error("no");
                                     }));
    // Also when nothing changed.
    history.transaction("Same", [&] { history.afterCommit(look); });
    CHECK(seen == std::vector<double> { 0, 2, 2 });
}
TEST_CASE("Fields say whether transactions and edits of theirs are recorded")
{
    StateHistory history;
    Number always("a"), asked("b"), never("c");
    asked.recording = Recording::Explicit;
    never.recording = Recording::Never;
    for (auto* field : { &always, &asked, &never })
        history.registerField(*field);
    const auto set = [&](Number& field, double value, const Options& options = {})
    { history.edit(field.id, [&]() -> Value { return value; }, options); };

    CHECK_THROWS_WITH(set(never, 1, Options(true)), "c is editor state, which History never records");
    CHECK_THROWS(history.beginGesture(never.id, Options(true)));
    history.transaction("Alone", [&] { set(never, 1); });
    CHECK(never.value == 1);
    CHECK_FALSE(history.canUndo());

    const auto all = [&]
    {
        set(always, 2);
        set(asked, 2);
        set(never, 2);
    };
    history.transaction("All", all);
    history.undo();
    CHECK(always.value == 0);
    CHECK(asked.value == 2);
    CHECK(never.value == 2);
    // Their own edits leave the redo there is.
    set(asked, 3);
    set(never, 3);
    CHECK(history.canRedo());
    history.redo();
    CHECK(always.value == 2);
    CHECK(asked.value == 3);
    CHECK(never.value == 3);

    set(asked, 4, Options(true));
    history.undo();
    CHECK(asked.value == 3);
    history.transaction("Asked", [&] { set(asked, 5, Options(true)); });
    CHECK_FALSE(history.canRedo());
    history.undo();
    CHECK(asked.value == 3);
}
TEST_CASE("Discarding a field forgets its gesture and its part of a transaction")
{
    StateHistory history;
    Number a("a"), b("b");
    history.registerField(a);
    history.registerField(b);
    history.beginGesture(a.id, Options(true));
    history.edit(a.id, []() -> Value { return 1.0; });
    history.discard(a.id);
    history.endGesture(a.id);
    CHECK_FALSE(history.canUndo());
    history.transaction("Both",
                        [&]
                        {
                            history.edit(a.id, []() -> Value { return 5.0; });
                            history.edit(b.id, []() -> Value { return 5.0; });
                            history.discard(a.id);
                        });
    CHECK(a.value == 1);
    CHECK(b.value == 5);
}
TEST_CASE("Commits are told with what they changed, after the fields' own listeners")
{
    StateHistory history;
    Number a("a"), b("b");
    history.registerField(a);
    history.registerField(b);
    std::vector<std::pair<std::set<std::string>, bool>> commits;
    int notified = 0;
    history.onCommit(
        [&](const std::set<std::string>& ids, bool replayed)
        {
            commits.emplace_back(ids, replayed);
            notified = a.notified;
            throw std::runtime_error("it is the listener's own");
        });
    history.edit(a.id, []() -> Value { return 1.0; });
    CHECK(notified == 1);
    // Nothing changed.
    history.edit(a.id, []() -> Value { return 1.0; });
    history.transaction("Both",
                        [&]
                        {
                            history.edit(a.id, []() -> Value { return 2.0; });
                            history.edit(b.id, []() -> Value { return 2.0; });
                            CHECK(commits.size() == 1);
                        });
    history.undo();
    CHECK(a.value == 1);
    using Commit = std::pair<std::set<std::string>, bool>;
    CHECK(commits
          == std::vector<Commit> { Commit { { "a" }, false }, Commit { { "a", "b" }, false },
                                   Commit { { "a", "b" }, true } });
}
