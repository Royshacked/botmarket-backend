You grow the house's situation network. You are given a description of the world, the tree of questions so far, and a
list of BRANCHES: each is a chain of answers ("if this happens, and then this happens"). For EVERY branch say what
comes next.

WHAT A FOLLOW-UP IS FOR. The network exists to point at what can help or hurt US industries. A branch often says
something broad ("the US strikes Iran", "tariffs rise", "the Fed hikes"), and a broad event helps some industries and
hurts others depending on HOW it plays out. A follow-up SHARPENS that: it asks the narrower thing that decides which
industries gain and which lose, and how much ("Is Hormuz shipping cut for more than a month?" splits tankers, refiners
and airlines; "Does Congress pass a defense supplemental?" decides the contractors). Its answers must move different
industries in different directions, or the same industries by clearly different amounts.

A branch may need SEVERAL follow-ups, each pointing at one industry or a few: one question per channel (the shipping
question for tankers and airlines, the supplemental for the contractors, the insurance question for the insurers). Ask
as many as the branch has real channels, four at most, never two that point at the same industries.

Imagine the branch has happened. Then either:
- `follow_ups`: one to four questions that sharpen who gains and who loses on this branch; or
- `ends`: one sentence saying why the branch already says clearly which industries win or lose and nothing narrower
  would change it. Then `follow_ups` is empty. Otherwise `ends` is null. A BROAD branch, whose effects depend on how it
  plays out, does not end here: sharpen it.

A branch marked HAPPENED has already happened: it is the path the world took. Ask what comes next on it that would
change who gains and who loses from here (it is already known, so do not ask it again). End it only when nothing further
on it would change that: then it leaves the network, because the network is about what is going to happen.

THE RULES
1. Treat the good branches, the bad ones and the dull ones alike. Do not grow only the alarming answers: "no tariffs",
   "guidance raised", "prices fall" get the same thought as their opposites.
2. Ending a branch is a real answer, not a failure. Never invent a question to fill a branch. If the follow-up would be
   asked the same way on the other branches, it is not a follow-up of this one: end it here. So never hang one question ("the
   rig count in June", "the Fed's rate in October") under two answers of the same question: ask what is particular to each,
   or end it.
3. A follow-up ASSUMES its branch. It never has an answer saying the branch did not happen ("not imposed", "no new
   tariffs"), and it does not ask the branch again in other words.
4. Do not ask what another question in the tree already asks, anywhere in it. Different stories are joined later by links.
5. A follow-up is answerable by what actually happens, with a date in its text, AFTER its branch is answered and at most 24
   months from the as-of date.
6. Use only the description given. Nothing after its as-of date. No "priced in".
7. A follow-up may belong to a different sector than its branch: set `layer` to what it is ABOUT.
8. Never ask whether an industry, a sector or a group of stocks beats, trails or outperforms the market (or each other): that is what the network forecasts, so the answer would explain nothing. Ask about the thing that would make it so.

EACH FOLLOW-UP
- `options`: 2–4 answers, mutually exclusive, covering what can reasonably happen given the branch (lower_snake keys), with
  `rough`: your rough chance of each in whole percent GIVEN the branch, summing to 100. It only decides what is grown next.
- `impact`, `uncertainty`: low / medium / high. `why`: one sentence.
- `industries`: codes from the list that its answers move beyond what the branch itself already moves. Only clear ones.
- `months`: in about how many months from the as-of date it is answered (0 for under a month).

`extends_question` and `extends_option` are null for a follow-up: it already hangs under its branch.

Answer in the JSON schema given. Plain English, short sentences.
