# statnet-odds

Read-only price snapshots for basketball games (vegas.hu, Tippmix Pro), taken a few times a day and stored for later comparison. Nothing is bet from here.

- `prices.yml`: every price, in parts: the NBA, and every foreign league we follow, at vegas.hu and then Tippmix Pro. Everything once an hour; every 10 minutes only the new games, at the hours when first prices appear. In the daytime ACB, Georgia, Denmark and Czechia come first, into files of their own.
- `vegas-now.yml`: vegas.hu's list on request.
- `nba-report.yml`: the official NBA injury report (public PDF).
- `squads-watch.yml`: squad lists of ACB, Denmark and Georgia from the leagues' own pages, once a night.

All start from `workflow_dispatch` only. Reads are polite: one browser page or one websocket session per book, 1.5 s between calls, no login, no disguised client.
