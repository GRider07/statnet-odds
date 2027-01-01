# statnet-odds

Read-only price snapshots for basketball games (vegas.hu, Tippmix Pro, Polymarket), taken a few times a day and stored for later comparison. Nothing is bet from here.

- `nba-watch.yml`: NBA prices, plus the official NBA injury report (public PDF) read just before them.
- `wide-watch.yml`: vegas.hu, then Tippmix Pro, every foreign league we follow, hourly. In the daytime ACB, Georgia, Denmark and Czechia come first, into files of their own.
- `vegas-list.yml`: vegas.hu's list of the same leagues every 10 minutes in the daytime, so a first price has its minute; `vegas-now.yml`: the same on request.
- `squads-watch.yml`: squad lists of ACB, Denmark and Georgia from the leagues' own pages, once a night.

All start from `workflow_dispatch` only. Reads are polite: one browser page or one websocket session per book, 1.5 s between calls, no login, no disguised client.
