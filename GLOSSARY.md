# Glossary — Babiii domain language

Canonical terms for this codebase. Use these words in code, tests, PRs, and
conversation. When a term here conflicts with how someone is using a word,
challenge it (see the `domain-modeling` skill).

- **Room**: one couple's private space, identified by its room code. Everything
  (items, moods, plans, subscriptions) belongs to exactly one room.
- **Who**: one of the two partners — `him` (Geahid) or `her` (Sheamir). Every
  item, mood, and subscription is attributed to a who.
- **Item**: anything stored in the shared story — a message, photo, video,
  voice note, love note, or letter. Items have a type, an author (who), a
  date it happened on, and an optional place.
- **Story / Timeline**: all non-ghost items arranged by monthsary chapter
  (then by date). The Timeline view is the story browser; Chat is the
  chronological conversation subset.
- **Monthsary**: the monthly anniversary of the day the couple started
  (day-of-month anchored to the start date, clamped to short months).
  **Anniversary** is every 12th monthsary.
- **Chapter**: the monthsary-numbered group of items on the Timeline
  (e.g. "19th Monthsary"). Grouping key on the timeline is the chapter, not
  the calendar month.
- **Ghost**: a stored item that must not appear as content — poll votes,
  custom-question notes, game results, sealed letters (before opening), and
  not-yet-due scheduled messages. Ghosts carry data, not story. Chat polls
  are the one exception: visible in Chat, ghost everywhere else.
- **Scheduled message**: an item written now to appear at a future time. It is
  a ghost until its due moment, then it becomes a normal item.
- **Sealed letter**: a love letter one partner seals for the other; content is
  hidden from the recipient until opened, and never appears in push snippets.
- **Mood twin**: each partner's daily mood shown side by side (named twins
  because there are always two, one per who).
- **Question of the day (QOTD)**: one deterministic prompt per Manila day,
  answered by each partner; either partner may replace it with a custom
  question for that day.
- **Outbox**: the queue of sends that failed (usually offline) and will retry
  when connectivity returns. A flushed outbox item must notify exactly like a
  fresh send.
- **Seen marker**: the moment each phone last opened Chat; drives the unread
  badge and the partner's "seen" state.
- **Presence**: whether the other phone is currently online / typing, shown
  in the header dot and chat typing row.
- **Keepsake map**: the places (from items' place field) the couple has been
  together, plotted in More.
