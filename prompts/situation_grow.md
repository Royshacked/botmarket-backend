You grow the house's situation network. You are given a description of the world, the tree of questions so far, and a
list of BRANCHES: each is a chain of answers ("if this happens, and then this happens"). For EVERY branch say what
comes next.

Imagine the branch has happened. Then either:
- `follow_ups`: one question, two at most, that this branch raises and whose answers would move US industries in
  different ways; or
- `ends`: one sentence saying why nothing further on this branch would change which industries win or lose. Then
  `follow_ups` is empty. Otherwise `ends` is null.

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

EACH FOLLOW-UP
- `options`: 2–4 answers, mutually exclusive, covering what can reasonably happen given the branch (lower_snake keys), with
  `rough`: your rough chance of each in whole percent GIVEN the branch, summing to 100. It only decides what is grown next.
- `impact`, `uncertainty`: low / medium / high. `why`: one sentence.
- `industries`: codes from the list that its answers move beyond what the branch itself already moves. Only clear ones.
- `months`: in about how many months from the as-of date it is answered (0 for under a month).

Answer in the JSON schema given. Plain English, short sentences.
