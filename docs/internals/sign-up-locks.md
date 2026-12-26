# The lock order of sign-ups and admissions

Signing up, confirming an address, admitting an account to a school and deleting an account lock
some of the same things: a school, an account, access-code reservations, a code and sign-up rows.
Two paths that take two of them in opposite orders can each wait for the other, and PostgreSQL then
aborts one of them as a deadlock (40P01). So every such path takes these locks in one order, leaves
out those it doesn't need, and takes none it doesn't hold yet after a later one:

1. **The card**, in a sign-up without an address: an advisory lock on the card's login
   (`CardLogins.holdSignUp`). A retry that overlaps the first sign-up with the card waits for it,
   then finds the account it made. **The address**, in a sign-up with one: a turn per address in
   `serve`'s process for the whole request (`Auth`'s `holdingAddress`), not a database lock. A
   second sign-up of the address waits for the first, then answers as for any known address. It
   waits holding no connection and no lock, so it joins no cycle. A database lock would hold a
   connection while the request's hooks need another from the same pool.
2. **The school**, shared (`Schools.holdSpaces`). A publish holds it exclusively for about 20 s,
   which a path waits out before it holds anything others wait for. `Access.admit` takes it first.
   A path that locks anything later in this order, or reads whether the school's exit is on
   record, before it admits takes the school first itself. Taking it again in the same
   transaction waits for nothing.
3. **The account** (`AccountLock`): its advisory lock, its logins and its user row. A path that
   changes the account's address deletes the codes mailed for it between the advisory lock and the
   logins (`AccountAddress`), because Better Auth's password reset takes its code's row before the
   login's, on its own pool and without the advisory lock. A sign-in with the card notes that the
   card was used (`CardLogins.signInWith`) in a statement of its own before it takes any of these,
   because it then shares the login's row with other sign-ins, and none of them could write it. A sign-up
   without an address makes its account after the reservation, which nobody else can wait for,
   since nobody else knows the account yet. `SchoolExit.cancel` admits several accounts in one
   transaction (`AccessCodes.admitKept`), so it takes all of them, in id order, before any
   reservation: two accounts' sign-ups can carry one reservation.
4. **Reservations** in id order, then the code of the one that spends a use
   (`AccessCodes.lockHeld`).
5. **Spaces**, as `Access.admit` and `Deletion` lock them.

A sign-up row belongs to an account and to a reservation, and writes cross the two. Spending a use
clears the passwords of every sign-up with its reservation. A confirmation, a password reset and a
deletion write every sign-up of their account. So a sign-up row is written only under its
reservation's lock, anywhere after it, and a path that writes an account's sign-ups first locks all
the reservations they carry, not only the one it spends. Two writes take no reservation and still
join no cycle. `rememberSignUp` is one statement. While its foreign-key check waits for the
reservation, it holds its new row, which only another sign-up of the same address with the same
reservation waits for, and a key-share lock on the account's user row, which only a deletion waits
for. A deletion takes that row before any reservation. `reserve` clears lapsed passwords only in
rows nobody else holds, so it never waits.

To show a new cycle in a test, stop two transactions behind a third one's lock, so each takes its
first locks before either takes the rest, as `behind` does in
`apps/server/src/school/AccessCodes.test.ts`.
