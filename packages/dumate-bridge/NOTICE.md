The account-scoped model catalog snapshot and validation in `lib/catalog.mjs`
and `lib/dumate.mjs` adapt the MIT-licensed model snapshot approach from
[RanceLee233/dumate-rance](https://github.com/RanceLee233/dumate-rance),
which derives from [R227BOUT/novadesk-dumate](https://github.com/R227BOUT/novadesk-dumate).
Their original copyright notice is retained in `LICENSE`.

The referenced plugins use DuMate desktop sign-in and the personal-points
gateway. DuMate-bridge continues to use the official DuMate Agent API Key;
no desktop credentials or gateway authentication code is included.

The conversation reuse in `lib/conversations.mjs` adapts the MIT-licensed room
reuse approach of the Tabbit plugin by chary1n in
[novadesk-community/plugins](https://github.com/novadesk-community/plugins/tree/main/packages/tabbit).
