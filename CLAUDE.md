@AGENTS.md

## Synchronizace (GitHub = hlavní kopie)
Tento projekt se automaticky synchronizuje mezi počítači majitele (Windows, Mac) přes větev `main`
na GitHubu (sync skript na každém PC: add, commit, pull --rebase, push).

**Pravidlo pro cloudové session (Claude Code na webu / v telefonu):**
- Na začátku pracuj nad aktuální `main` (`git pull --rebase origin main`).
- Po dokončení práce změny commitni a pushni **přímo do `main`**: `git pull --rebase origin main && git push origin HEAD:main`.
  Nevytvářej vlastní větev ani pull request, pokud o to majitel výslovně nepožádá.
- Když `pull --rebase` skončí konfliktem, nic nepřepisuj (žádný force-push), konflikt popiš majiteli a počkej.
- Zprávy commitů piš česky a stručně.

## Data, která v repu nejsou
`prisma/dev.db` (zakázky), `.env.local` (klíče), fotky a videa zakázek jsou jen na PC v ateliéru, schválně ne na GitHubu.
V cloudu jde upravovat a testovat kód, ale Hub se skutečnými daty tam neběží. Na PC se změny projeví až po `npm run build` a restartu.
