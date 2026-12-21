# Impeccable for Codex

The project includes [Impeccable](https://github.com/pbakaus/impeccable) 4.13.16 under [`.agents/skills/impeccable`](../../../.agents/skills/impeccable/SKILL.md). Its [agents](../../../.agents/skills/impeccable/agents/) support design review, motion, assets, documentation and manual edits. The viewer build and CI do not depend on this tooling.

Codex discovers the five [project agents](../../../.codex/agents/) in a trusted checkout. Each TOML file there is a relative symlink to the corresponding role in the skill. Use a checkout that preserves symlinks and start a new Codex session after changing roles.

The [Codex hooks](../../../.codex/hooks.json) invoke the project launcher after edits and when Codex stops. The launcher looks for a compatible engine and can download version 0.1.51 into a user cache. It verifies downloads against the [bundled checksums](../../../.agents/skills/impeccable/scripts/engine-checksums.txt). Review the hooks before enabling them. The launcher also works directly from the repository root.

```sh
.agents/skills/impeccable/scripts/impeccable --version
.agents/skills/impeccable/scripts/impeccable detect http://127.0.0.1:18080/ --json
```

Start the [Compose viewer](../compose.md) before running the detector. To review a change, try `$impeccable audit` and then `$impeccable polish`. Check the diagram at enlarged text sizes and follow a record through an edit. Keep local screenshots, audit history, hook caches and Codex attachments out of commits.

## Refresh the installation

Run the installer in a disposable project first. The installer downloads the skill bundle separately, so check the version in `SKILL.md` and the engine version in `scripts/VERSION` before copying changes. Compare the entire skill directory and merge hook changes with any other project hooks.

```sh
npx --yes impeccable@4.13.16 install -y --providers=codex --scope=project
```

Keep the upstream bundle intact. The formatter and linter skip only this skill within the agent directory. Update the version references and notices when refreshing it.

When the installer adds, renames or removes a role, review its instructions and update the matching link in `.codex/agents/`. To check discovery from the project root, compare the names below with the `name` fields in the skill's TOML files.

```sh
codex debug prompt-input | grep -oE 'impeccable_[a-z_]+' | sort -u
```

## Third-party notices

- [Impeccable](https://www.npmjs.com/package/impeccable/v/4.13.16) uses the [Apache License 2.0](LICENSE). The project credits Anthropic’s frontend-design skill.
- The bundled `scripts/modern-screenshot.umd.js` matches `dist/index.js` from [modern-screenshot 4.7.0](https://www.npmjs.com/package/modern-screenshot/v/4.7.0). See its [MIT license](modern-screenshot.LICENSE).
