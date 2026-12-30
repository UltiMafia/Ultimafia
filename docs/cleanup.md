# Cleaning up a checkout

Run from the root project directory to remove this checkout's build output
(`node_modules`, `react_main/node_modules`, `react_main/build_public`):

```bash
bash cleanup.sh --dry-run   # show what would be deleted
bash cleanup.sh             # confirm, then delete
bash cleanup.sh --yes       # skip the confirmation prompt
```

It is scoped to this directory: it does not stop containers, remove images, or
touch Docker volumes or the tracked `package-lock.json` files. If you also
want to clear Docker's own leftovers, `bash cleanup.sh --docker-garbage`
removes dangling images and unused anonymous volumes only — named volumes such
as `ultimafia_mongodb` are never candidates.
