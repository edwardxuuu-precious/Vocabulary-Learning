"""Check the negations of the arithmetic invariants with Z3 (z3-solver 4.13.3)."""
from z3 import And, Bools, BoolVal, If, Ints, Not, Or, Solver, Sum, unsat

def prove(name, assumptions, prop):
    solver = Solver()
    solver.add(*assumptions, Not(prop))
    result = solver.check()
    if result != unsat:
        raise AssertionError((name, result, solver.model() if str(result) == "sat" else None))
    print(name, "UNSAT")

n, i, old = Ints("new_words index legacy")
domain = [n >= 0, i >= 0, i < 98, old >= 0, old <= 98]
picture = i < old + (n + 10) / 20
film = i < old + n / 20
prove("picture threshold", domain, picture == (n >= 20 * (i - old) + 10))
prove("film threshold", domain, film == (n >= 20 * (i - old) + 20))
prove("film implies picture", domain, If(film, picture, True))
m, old2 = Ints("more_words more_legacy")
prove("reward persistence", domain + [m >= n, old2 >= old], And(
    If(picture, i < old2 + (m + 10) / 20, True),
    If(film, i < old2 + m / 20, True)))

limit, used, now, until, later, lease, midnight = Ints("limit used now until later lease midnight")
def smaller(a,b): return If(a < b, a, b)
def larger(a,b): return If(a > b, a, b)
domain = [limit >= 0, used >= 0, used <= limit, now >= 0, later >= now,
          until <= now + limit - used, lease > 0, midnight > now]
charged = larger(0, smaller(later, until) - now)
prove("settlement stays within daily allowance", domain, And(used + charged <= limit, charged <= later - now))
renewed = smaller(smaller(now + lease, now + limit - used), midnight)
prove("lease ends at quota or midnight", domain, And(renewed >= now, renewed <= midnight, used + renewed - now <= limit))
t1, t2 = Ints("t1 t2")
def elapsed(a,b): return larger(0,smaller(b,until)-a)
prove("splitting an interval never charges twice", domain+[now <= t1,t1 <= t2],
      elapsed(now,t1)+elapsed(t1,t2)==elapsed(now,t2))

# An item can be missing, observed correct, or observed otherwise. An empty
# questionnaire must not acquire mastery through universal truth on an empty set.
present=Bools("has_look has_read has_meaning has_recall")
correct=Bools("ok_look ok_read ok_meaning ok_recall")
confirmed=Sum([If(And(p,c),1,0) for p,c in zip(present,correct)])
all_expected=And(*(present+correct))
prove("four confirmed dimensions iff full independent mastery", [], (confirmed==4)==all_expected)
prove("an incomplete assessment cannot grant a whole word", [Not(And(*present))], confirmed<4)

# For an arbitrary normalized English key, membership in the reward ledger is
# the union of the previous ledger and newly eligible evidence.
previous,first,second=Bools("previous_credit first_delivery second_delivery")
def award(old,hit): return Or(old,hit)
prove("credit survives reordering and duplicate deliveries", [],
      award(award(award(previous,first),second),first)==award(award(previous,second),first))
prove("an inconclusive replay cannot revoke permanent credit", [previous],
      award(previous,BoolVal(False)))
