---
title: "Editor update paths and shared facts"
description: "Inventory production editor extensions, their refresh inputs, and the phases that own their update cost."
---

This inventory covers hand-maintained source fragments and plugins without source
fragments. Generated `main.js` bundles are excluded. Refresh the entry when an editor
extension or update listener is added, removed, or changes its update predicate.

## Shared facts contract

`plugins/bob-ledger-tools/src/015-editor-facts.js` caches immutable line source facts by
CodeMirror document identity. It materializes full text only when a caller explicitly
asks, normalizes folded and disjoint visible ranges to whole lines, and shares line
tokens across requesting providers. Per-view selections, source paths, visible spans,
and syntax-tree results stay on the view/update side of the cache. Each provider keeps
its own grammar and decoration precedence.

`plugins/bob-ledger-tools/src/015b-daily-context-incremental.js` adds the
daily-context conveniences: one cached source-row table per document
(`dailyContextDocState`), one namespaced per-document sidecar
(`dailyContextStore`), and the shared incremental driver
(`updateDailyContextDecorations`), which maps retained decorations through the
transaction ChangeSet and rebuilds only dirty visible rows (every visible row on
document edits, added/removed rows on viewport movement, selection-dirty rows
for selection-sensitive marks, old/new cursor rows for cursor-owned marks).

Consumers use `editorVisibleLineFacts(view, update, lineNumbers?)`. Selection-sensitive
providers use `editorSelectionDirtyLineNumbers(update)` to include every old and new
selection range and its extent. Edit handlers use `editorChangedLineNumbers(update)`;
unchanged decorations map through the transaction `ChangeSet` before
`mapAndReplaceEditorDecorations` replaces dirty line spans. Fenced-code edits refresh
the visible context because they can change syntax exclusions below the edit.

Trigger codes below: **D** document change, **V** viewport change, **S** selection
change, **E** editor effect or explicit refresh, **M** metadata/config/time event,
**F** focus change. “Visible” means work is limited to current visible rows after any
document-level context index is obtained. “Document” means a full-note read or index is
still involved and is a migration target unless the row calls out a structural reason.

## Production update inventory

| Source path | Trigger | Source work and selection dependency | Owner / disposition |
| --- | --- | --- | --- |
| `plugins/block-id-prompt/src/100-plugin-lifecycle.js` | D | Updates prompt state from the changed document; no decoration set or selection repaint. | Separate prompt feature; retain its document-change guard. |
| `plugins/bob-articles/src/030-plugin.js` | D | Reads the current editor text for article state; selection independent. | Card-hosts (`bob-cli-s9.15.1.7`); classify as a full-text reader or cache it. |
| `plugins/bob-articles/src/035-plugin-look.js` | D/V | Builds visible article look decorations from document text; selection independent. | Card-hosts; preserve the layout and look model. |
| `plugins/bob-chips/src/010-load.js` | setup | Registers the plugin's editor extensions; no per-update scan itself. | Chips (`bob-cli-s9.15.1.6`); registration owner only. |
| `plugins/bob-chips/src/049-live-context.js` | D | Caches fence and frontmatter membership by document identity; no full-string materialization. | Chips (`bob-cli-s9.15.1.6`); shared by Live Preview discovery. |
| `plugins/bob-chips/src/050-live-preview.js` | D/V/S/E | Discovers chips on visible or dirty lines against the cached fence/frontmatter index; selection reveal is span-local. | Chips (`bob-cli-s9.15.1.6`); incremental updates via `052-live-incremental.js`. |
| `plugins/bob-chips/src/052-live-incremental.js` | D/V/S/E | Maps retained decorations and rebuilds old/new selection lines, viewport deltas, and fence-dependent visible chips. | Chips (`bob-cli-s9.15.1.6`); standalone local cache, not a ledger-tools import. |
| `plugins/bob-chips/src/077-command-keymap.js` | D/V/S/F | Schedules command feedback and focus-owned chips; command feedback legitimately follows selection/focus. | Chips; retain the hint painter's focus/selection scheduling. Copy-chip decorations are owned by 050. |
| `plugins/bob-ledger-tools/src/139h-task-settle-pending.js` | S | Tracks pending task-settle intent at the active selection; behavioral listener, not a mark renderer. | Separate task-settle behavior; retain selection tracking. |
| `plugins/bob-ledger-tools/src/142f-block-marks-editor.js` | D/V/E | Builds blocked-reason marks over visible lines; selection is intentionally ignored. | Link-marks (`bob-cli-s9.15.1.5`); keep selection-independent refresh. |
| `plugins/bob-ledger-tools/src/170-plugin-lifecycle.js` | D/E | Schedules relation-index overlay refresh after document edits; no per-cursor rebuild. | Link-marks / lifecycle; keep explicit index refresh fan-out. |
| `plugins/bob-ledger-tools/src/220-plugin-heading-and-review.js` | D/V | Reads document text and line offsets for heading/review structure; selection independent. | Card-hosts; preserve heading ownership and structural layout. |
| `plugins/bob-ledger-tools/src/240d-plugin-property-card-host-editor.js` | D/V/M | Coordinates property-card editor decorations and host state; card geometry can be structural. | Card-hosts; document each layout/reveal dependency before narrowing refreshes. |
| `plugins/bob-ledger-tools/src/240e-plugin-property-card-title-slot.js` | editor state | Maintains the title slot's editor decoration/ownership state; the update listener only re-measures a pending scrollTarget rescue, never rebuilds decorations on selection. | Card-hosts; preserve title placement and source ownership. |
| `plugins/bob-ledger-tools/src/240i-plugin-property-card-title-ownership.js` | StateField | Title range recomputed only on owner change or document edits; selection flips only a cheap reveal flag with no source read. | Card-hosts (`bob-cli-s9.15.1.7`); the bounded selection-reveal pattern, already correct. |
| `plugins/bob-ledger-tools/src/240q-plugin-property-card-frontmatter-ownership.js` | D/M | Updates frontmatter ownership and title ranges; full source structure is relevant. | Card-hosts; preserve Find reveal and frontmatter boundaries. |
| `plugins/bob-ledger-tools/src/240wg-plugin-cabinet-absorb-editor.js` | StateField | Hidden ranges rebuilt only on absorb-claim changes or document edits; selection maps to cheap per-range inside flags, and the Find-open observer re-evaluates without a source read. | Card-hosts (`bob-cli-s9.15.1.7`); retain for cabinet layout and Find reveal. |
| `plugins/bob-ledger-tools/src/241ae-plugin-projects-catalog.js` | D/M | Reads full note text, then resolves visible catalog rows. | Card-hosts; keep stored catalogs byte-identical and cabinet fallback working. |
| `plugins/bob-ledger-tools/src/241aj-plugin-areas-catalog.js` | D/M | Reads full note text, then resolves visible catalog rows. | Card-hosts; keep stored catalogs byte-identical and cabinet fallback working. |
| `plugins/bob-ledger-tools/src/241al-plugin-cabinet-host-catalogs.js` | setup | Installs the cabinet-absorb editor extension; no per-update scan of its own. | Card-hosts (`bob-cli-s9.15.1.7`); absorb behavior owned by 240wg. |
| `plugins/bob-ledger-tools/src/241d-plugin-notebook-catalog.js` | D/V/M | Uses full note text plus line-indexed catalog regions; selection independent. | Card-hosts; retain layout-producing catalog state. |
| `plugins/bob-ledger-tools/src/241f-plugin-notebook-header.js` | setup | Registers the shared notebook-header extension built in 241g; no independent update path. | Card-hosts (`bob-cli-s9.15.1.7`); rebuild predicate owned by 241g. |
| `plugins/bob-ledger-tools/src/241g-plugin-notebook-header-live.js` | D/V/M | Reads full note context and resolves header anchors; selection independent. | Card-hosts; preserve header ownership and live metadata refresh. |
| `plugins/bob-ledger-tools/src/241hg-plugin-bank-subscription-header.js` | D/V/M | Reads note text to place subscription headers and line anchors; selection independent. | Card-hosts; retain structural header placement. |
| `plugins/bob-ledger-tools/src/241k-plugin-bank-actions.js` | keymap | Enter-key command only; no decoration set or per-update scan. | Card-hosts (`bob-cli-s9.15.1.7`) audit; command-only reads are not editor-renderer work. |
| `plugins/bob-ledger-tools/src/241p-plugin-bank-marks.js` | D/V/S/M | Uses document/path-cached bank tokens and indexed visible rows; selection reveals bank marks. Report/catalog freshness stays independent of the token cache. | Task-structure (`bob-cli-s9.15.1.3`); migrated. |
| `plugins/bob-ledger-tools/src/241q-plugin-album-catalog.js` | D/M | Reads full note text and resolves catalog rows; selection independent. | Card-hosts; retain catalog order and ownership. |
| `plugins/bob-ledger-tools/src/241t-plugin-album-records.js` | D/M | Rebuilds the record-card decoration after model or note changes; selection independent. | Card-hosts; preserve layout-producing record rows. |
| `plugins/bob-ledger-tools/src/242k-plugin-record-sheet.js` | D/V/S/E | Host rebuilds on document, viewport, path, and refresh-effect changes; pure cursor motion rebuilds only when it crosses the walk-line reveal boundary (`recordSheetSelectionNeedsRebuild`), otherwise the cached decorations return with no source read. | Card-hosts (`bob-cli-s9.15.1.7`); walk-line reveal is the only selection-sensitive output. |
| `plugins/bob-ledger-tools/src/242v-plugin-record-walk-rail.js` | D/V (+S boundary) | Shares the sheet's editor cache, signature dedupe, and viewport skip; each build stores the walk-line range and reveal bit that feed the selection gate. | Card-hosts (`bob-cli-s9.15.1.7`); rail visibility follows the sheet's reveal boundary. |
| `plugins/bob-ledger-tools/src/248c-plugin-bank-setup-hosts.js` | D/V/M | shouldRebuild only on Live Preview toggle; lint marks cached by report fingerprint and delta-mapped across edits; builders read no selection. | Card-hosts (`bob-cli-s9.15.1.7`); retain hub ownership and setup lint behavior. |
| `plugins/bob-ledger-tools/src/249d-plugin-home-card-host.js` | D/V/M | shouldRebuild only on Live Preview toggle; builders read no selection. | Card-hosts (`bob-cli-s9.15.1.7`); preserve title/frontmatter ownership and Find reveal. |
| `plugins/bob-ledger-tools/src/249db-plugin-home-card-vim-navigation.js` | key/focus | Reads card title and line structure for navigation commands; no decoration rebuild. | Card-hosts audit; command-only reads are not editor-renderer work. |
| `plugins/bob-ledger-tools/src/249i-plugin-notebook-card-host.js` | D/V/M | shouldRebuild only on Live Preview toggle; builders read no selection. | Card-hosts (`bob-cli-s9.15.1.7`); preserve card ownership and rail behavior. |
| `plugins/bob-ledger-tools/src/249n-plugin-prose-note-card-host.js` | D/V/M | shouldRebuild only on Live Preview toggle; builders read no selection. | Card-hosts (`bob-cli-s9.15.1.7`); preserve prose-card ownership. |
| `plugins/bob-ledger-tools/src/249s-plugin-ref-note-card-host.js` | D/V/M | shouldRebuild only on Live Preview toggle; builders read no selection. | Card-hosts (`bob-cli-s9.15.1.7`); preserve ref-card ownership. |
| `plugins/bob-ledger-tools/src/250-plugin-freshness-mark-model.js` | D/V/S/E/M | Uses shared visible-line facts and cached syntax exclusions; snapshot/clock inputs stay separate and selection reveals source. | Task-marks (`bob-cli-s9.15.1.4`); bounded dirty-line updates, full rebuild only for refresh effects, Live Preview/path changes, or fence edits. |
| `plugins/bob-ledger-tools/src/264b-plugin-no-reply-pills.js` | D/V/S | Shared visible rows and cached syntax exclusions; selection updates only dirty lines. | Daily-context (`bob-cli-s9.15.1.2`); retain pill output and mail refresh inputs. |
| `plugins/bob-ledger-tools/src/264-plugin-task-anatomy-marks.js` | D/V/S/E | Visible rows use the cached anatomy forest. Selection reveals identity emoji and direct `sase` openers. A cached Bob SASE opener lookup lets its recipe card own valid fences. Reading view maps list items and bare code blocks by section and source line. | Anatomy and requirements share one Markdown index per forest build. Unchanged editor documents skip `doc.toString()`. |
| `plugins/bob-ledger-tools/src/264a-plugin-task-todos-marks.js` | D/V/S/E | One text check per document version decides whether a note says `TODO`; without it the plugin holds no decorations. With one, records come from the cached anatomy note model and only visible rows paint. A selection repaints the rows it covers, and a plain cursor move repaints nothing. | Task TODO marks (`bob-cli-13p.4`); a comment or a parent row can change a distant count, so an edit rebuilds the visible rows. |
| `plugins/bob-ledger-tools/src/264b-plugin-answered-pills.js` | D/E | One text check per document version decides whether a note holds an answer; without one the plugin holds no decorations. With one, pills come from the cached anatomy note model. A cursor move or a scroll costs nothing. | Question tasks (`bob-cli-13r.1.8`); an edit looks up the type of each answered open task, about 0.1 ms apiece. Nothing is looked up without a `questions:` block. |
| `plugins/bob-ledger-tools/src/264-plugin-task-drawer-marks.js` | D/V | Reads visible drawer rows from a cached index of unfenced children. CSS `.cm-active` reveals the authored source; decorations are selection-independent. | Task-structure (`bob-cli-s9.15.1.3`); migrated. Bold drawer names and ordinary ALL-CAPS bullets unchanged. |
| `plugins/bob-ledger-tools/src/264-plugin-task-reqs.js` | D/V/S | Caches a requirement forest built from physical fence and list boundaries. Indent and marker edits invalidate the forest. Only visible rows paint. | Task-structure (`bob-cli-s9.15.1.3`); migrated. |
| `plugins/bob-ledger-tools/src/264-plugin-task-tag-marks.js` | D/V/S/E | Shared visible-line facts and cached syntax exclusions cover identity and independent `#agent` marks. Reading view groups tags by owning list item only in sections containing `#agent`. The `#agent` capsule names a machine from the `sase` block on the lines below, read from the cached anatomy note model. | Bounded dirty-line updates, plus the visible `#agent` lines on each edit because their machine can change below them. Reading view indexes a section's note text once. One frame later, marked sections recheck anchors replaced by Tasks. No vault reads or new observers. |
| `plugins/bob-ledger-tools/src/265-plugin-priority-marks.js` | D/V/S/E/M | Uses shared visible line facts; updates dirty selection/edit/viewport spans and maps retained decorations. | Editor-core (`bob-cli-s9.15.1.1`); representative migrated provider. |
| `plugins/bob-ledger-tools/src/266-plugin-date-marks.js` | D/V/S/E | Uses shared visible-line facts and cached syntax exclusions; selection controls source reveal. | Task-marks (`bob-cli-s9.15.1.4`); bounded dirty-line updates, date rules authoritative. |
| `plugins/bob-ledger-tools/src/268-plugin-ledger-type-marks.js` | D/V/M | Cached document link index, visible catalog targets, selection-independent output (pure cursor movement keeps the set). | Daily-context; cache target lookup and keep metadata/config separate. |
| `plugins/bob-ledger-tools/src/268-plugin-progress-marks.js` | D/V/E | Uses shared document text and indexed visible rows; selection is deliberately ignored. | Task-marks (`bob-cli-s9.15.1.4`); bounded dirty-line updates, progress output unchanged. |
| `plugins/bob-ledger-tools/src/270-plugin-dependency-model.js` | D/V/S/E | Scans visible task lines using dependency context; selection can reveal the token. | Link-marks; keep dependency grammar and staging behavior unchanged. |
| `plugins/bob-ledger-tools/src/271b-plugin-frees-marks.js` | D/V/M | Reads full source to find candidate links, then paints visible candidates; selection independent. | Link-marks; cache document candidates and keep time/memo inputs separate. |
| `plugins/bob-ledger-tools/src/271c-plugin-off-clock-link-chips.js` | D/V | Splits the full note, then paints visible links; selection independent. | Link-marks; use shared source rows while preserving cross-note lookup. |
| `plugins/bob-ledger-tools/src/271e-plugin-mail-link-marks.js` | D/V/M | Shared visible rows against the cached document, cached syntax exclusions; selection independent. | Daily-context; retain task-child context and the mail refresh TTL/relevance gate. |
| `plugins/bob-ledger-tools/src/271g-plugin-keep-moving-marks.js` | D/V/M | Reads full note candidates and paints visible rows; selection independent. | Link-marks; keep rings/pills selection independent. |
| `plugins/bob-ledger-tools/src/271i-plugin-gmail-open-hint.js` | D/S/M | Cursor-owned hint from cached same-note context; viewport-only movement keeps the set, selection replaces old/new cursor rows. | Daily-context; update old/new cursor lines and preserve target/highlights refresh. |
| `plugins/bob-ledger-tools/src/271-plugin-unblocked-glyph.js` | D/V/E | Uses shared document text and indexed visible rows; selection is deliberately ignored. | Task-marks (`bob-cli-s9.15.1.4`); bounded dirty-line updates, no-selection-refresh preserved. |
| `plugins/bob-ledger-tools/src/272d-plugin-block-mark-folds.js` | D/V/S | Scans visible block rows and selection-sensitive folds. | Link-marks; retain folds and editable source reveal. |
| `plugins/bob-ledger-tools/src/272-plugin-blocks-model.js` | D/V/S/E | Scans visible block-chip rows with indexed task/block context. | Link-marks; preserve widget ordering, targets, and metadata refresh. |
| `plugins/bob-ledger-tools/src/273-plugin-pomodoro-home-chips.js` | D/V/M | Per-document cached home model (metadata/refresh-seq keyed), visible entries only. | Daily-context; cache section boundaries and row indexes. |
| `plugins/bob-ledger-tools/src/275-plugin-today-marks.js` | D/V/E/M | Uses shared visible-line facts, cached syntax exclusions, and cached Today rows; selection is deliberately ignored. | Task-marks (`bob-cli-s9.15.1.4`); bounded dirty-line updates, current-day refresh preserved. |
| `plugins/bob-ledger-tools/src/277a-plugin-snooze-marks.js` | D/V/E/M | Uses shared visible-line facts, cached syntax exclusions, and snooze context; selection is deliberately ignored. | Task-marks (`bob-cli-s9.15.1.4`); bounded dirty-line updates, clock/snapshot inputs stay separate. |
| `plugins/bob-ledger-tools/src/278a-plugin-snooze-row-paint.js` | D/V/E/M | Uses shared document text with dirty-line scoping; selection independent. | Task-marks (`bob-cli-s9.15.1.4`); bounded dirty-line updates through one visibility predicate, full-note classification unchanged. |
| `plugins/bob-ledger-tools/src/278e-plugin-gap-section-paint.js` | D/V/S(boundary)/E/M | The row painter and ghost-row StateField share `278ea` memos: a per-document Gaps parse is carried across edits that touch no Gaps region, structural line, or earlier line count, and the ribbon, model, and paint reuse their inputs' identities. Selection rebuilds only when crossing a painted row; visible rows revalidate the shared Day Strip stats cache. | Gap-notes paint (`bob-cli-s9.19.5`); timed in the expanded gate, caret movement elsewhere reuses the decoration set. |
| `plugins/bob-ledger-tools/src/278-plugin-relation-model.js` | D/V/S/E | Scans visible relation/task lines using the relation index. | Link-marks; preserve relation grammar and refresh effects. |
| `plugins/bob-ledger-tools/src/279-plugin-pomodoro-theme-chips.js` | D/V/S/M | Per-document section/fence context, visible theme rows; selection updates only affected lines. | Daily-context; preserve configured/unconfigured hue and clock inputs. |
| `plugins/bob-ledger-tools/src/279-plugin-root-marks.js` | D/V/S/E | Uses shared visible-line facts and cached syntax exclusions. | Task-marks (`bob-cli-s9.15.1.4`); bounded dirty-line updates, root semantics preserved. |
| `plugins/bob-ledger-tools/src/279-plugin-task-theme-editor.js` | D/V/S/E/M | Uses shared visible-line facts and cached syntax exclusions; some selection transitions reveal field text. | Task-marks (`bob-cli-s9.15.1.4`); bounded dirty-line updates, theme/catalog inputs and the single hue resolver preserved. |
| `plugins/bob-ledger-tools/src/284-plugin-task-link-marks.js` | D/V/E/M | Reads the full note model for same-note task targets, then paints visible links; selection-independent. A link to a requirement is looked up in the note's requirement index (`148a-task-link-req-marks.js`), built at most once per document version and only when a checkbox without `#task` carries an ID; other notes answer from the index in `264a-plugin-task-todos-store.js`. | Link-marks; index same-note targets and retain cross-note refresh behavior. Requirement marks (`bob-cli-18w.1.10`) add no file read, and repaint only when a state or title they show changed. |
| `plugins/bob-ledger-tools/src/284b-plugin-task-link-agent-marks.js` | D/V/E/M | Reuses the ring's document model and per-build target memo, then paints visible agent marks; selection-independent. A waiting task's machine comes from the same-note document model or the target index in `264a-plugin-task-todos-store.js`. | Link-marks; share the target verdict with the ring and retain agent refresh behavior. Painting reads no file. A machine-only edit refreshes these marks and no TODO pill. |
| `plugins/bob-ledger-tools/src/284d-plugin-task-todo-links.js` | D/V/E/M | Reuses the ring's document model and paints a pill after visible links; selection-independent. Counts are looked up in an index per target note (`264a-plugin-task-todos-store.js`), which reads each file revision once and scans an edited note once per pause. The same extension tells the store which editors are open. | Task TODO marks (`bob-cli-13p.5`); one lookup per target and build, and a refresh only when a count shown can have changed. |
| `plugins/bob-ledger-tools/src/291e-plugin-event-link-times.js` | D/V/E/M | Reads full event/link context and paints visible time pills; selection-independent. | Daily-context / link-marks; retain event-time refresh and click targets. |
| `plugins/bob-ledger-tools/src/291h-plugin-snooze-woken-pills.js` | D/V/E/M | Uses shared document text and indexed visible rows; selection-independent. | Task-marks (`bob-cli-s9.15.1.4`); bounded dirty-line updates, clock refresh separate from parsing. |
| `plugins/bob-ledger-tools/src/291-plugin-gcal-events.js` | D/V/S/E/M | Per-document scan cache (minute/day/path keyed, thrash-free across editors), visible event rows, selection updates only dirty lines. | Daily-context; cache section/fence/block lookup and keep clock refresh distinct. |
| `plugins/bob-ledger-tools/src/296c-plugin-intention-card-host.js` | D/V/M | shouldRebuild only on Live Preview toggle; display model reads metadata-confirmed source with a per-path epoch so stale reads never resurrect. | Card-hosts (`bob-cli-s9.15.1.7`); preserve title-slot ownership and rail states. |
| `plugins/bob-ledger-tools/src/296d-plugin-intention-card-title-slot.js` | D/V/M | Live Preview decorations built through the shared host; title-slot adoption and metadata refresh driven, builders read no selection. | Card-hosts (`bob-cli-s9.15.1.7`); cursor-touch reveal is native/CSS, not a decoration rebuild. |
| `plugins/bob-mail/src/055-plugin-archive-banner.js` | D/V/M | Reads note lines and visible mail rows; selection independent. | Card-hosts audit; preserve banner placement and mail metadata refresh. |
| `plugins/bob-navigation-hotkeys/src/490-plugin-lifecycle.js` | S/F/E | Selection and focus drive navigation/action state, not selection-independent marks. | Separate navigation behavior; retain task identity and gesture semantics. `676a` defines no editor extension (command-only). |
| `plugins/bob-navigation-hotkeys/src/676-plugin-open-notes-uri.js` | D/E | StateField flash mark driven only by its landing effect; document edits only map the range. | Separate navigation behavior; effect-owned flash registered by 490, selection independent. |
| `plugins/bob-navigation-hotkeys/src/677d-highlights-hints.js` | D/E | StateField rail marks driven only by their highlight effect; document edits only map ranges. | Separate navigation behavior; effect-owned marks registered by 490, selection independent. |
| `plugins/bob-navigation-hotkeys/src/677f-highlights-open-cue.js` | D/S/E | StateField open cue driven by its effect and gated to the cursor line; document edits map the anchor. | Separate navigation behavior; cursor-line gating is the only selection read, registered by 490. |
| `plugins/bob-sase/src/065-highlights.js` | D/E | A StateField uses the cached fence scan for each immutable document. A marker check skips the structural scan on ordinary notes. Marks map through edits inside payloads until the next semantic response. Selection and scrolling reuse the decoration set. | Bob SASE owns the fence scan, local highlights, semantic tokens and diagnostic underlines. |
| `plugins/bob-sase/src/066-hover.js` | E/S | A CM6 hover tooltip waits 400 ms over the editor. The command opens a keyboard tooltip at the cursor. Both query only a synchronized payload and offer fixes on diagnostics. Edits and cursor movement dismiss the card. | Bob SASE renders Markdown on demand and unloads the renderer with the tooltip. |
| `plugins/bob-sase/src/067-opener.js` | D/S/E | A StateField follows the fence line being typed and the closer Obsidian paired with it. It holds `null` elsewhere and reads one line per typed key. Only Enter at the end of a `sase` opener indexes the note. | Bob SASE checks the proposed document before the edit, and that projection is the one the next key reuses. |
| `plugins/bob-sase/src/068-completion.js` | D/S/E | A view plugin follows typing and deletion in one payload token and owns the request in flight. The tooltip field maps held rows through each edit, narrows them, and closes on anything else. The editor captures keys before Vim. | Only payload requests flush the cached fence projection early. Held rows are for display. An accept needs the current reply within 250 ms, and moves, blur and rebinds cancel it. |
| `plugins/bob-sase/src/068-menu.js` | S/E | The completion and quick-fix list keeps one DOM and one key scope while rows show, and repaints changed rows in place. It mounts at most 100 rows around the selection. Ctrl+N and Ctrl+P stay scoped until it closes. | Bob SASE shares the list between completion and quick fixes. The documentation pane has a fixed height, so a selection change never resizes the menu, and its Markdown renderer unloads with the row. The startup message has its own class and owns no keys. |
| `plugins/bob-sase/src/068-suggest-guard.js` | D/S | The EditorSuggest trigger closes vault suggestions inside a task recipe and delegates everywhere else. | The cursor lookup reuses the cached CM6 Text snapshot and its marker check, even offline. |
| `plugins/bob-sase/src/069-card.js` | D/S/E | The shared renderer paints visible payload rows with the editor token styles. A disclosure expands blocks longer than six rows. Only a click measures the text under the pointer. | Bob SASE reuses semantic tokens, diagnostics and the task preview. |
| `plugins/bob-sase/src/069-surfaces.js` | D/S/E | A direct CM6 field replaces unselected Live Preview fences. Selection changes rebuild only on fence crossings. The Reading View code processor matches list rows to a shared source index and releases each card on unload. | Both paths reuse the task fence scanner. Preview replies are checked against the payload digest outside the editor update. |
| `plugins/bob-sase/src/069-todos.js` | D/S/E | A StateField paints TODO markers in the raw fence. It asks Ledger Tools' `api.taskTodos` only when a recipe says `TODO`, and scans each document once. | Task TODO marks (`bob-cli-13p.4`); cards and the field share the scan. |
| `plugins/bob-sase/src/070-plugin.js` | D/E/M | Registers the editor fields, recipe processor, hover source, completion controller and commands. Workspace changes debounce document sync for 80 ms. Batched server replies refresh editor panes and mounted reading cards. | Bob SASE shares one virtual document across panes. |
| `plugins/bob-snippets/src/060-cm6-extension.js` | StateField / Prec.high keymap | `snippetSessionField` returns `null` idle with an `O(1)` update that touches no `doc.toString()` and reuses `Decoration.none`; active edits remap stops through the transaction changeset. Only Tab and picker actions look up the recipe scope. They reuse Bob SASE’s immutable document projection or cache the guarded scanner’s spans by CM6 Text after a marker check. The two Snipstop exports refresh off the key path. | Snippets (`bob-cli-114`); keep the idle fast path and zero-shift tabstop decorations. |
| `plugins/task-status-cycler/src/199a-req-typing.js` | D/S/E | The typing assist checks the same physical fence boundaries as the requirement reader. An effect arms a StateField without decorations and any other edit or caret move disarms. | Task-structure typing; behavioral, not a mark renderer. |
| `plugins/task-status-cycler/src/199c-task-drawer-typing.js` | D/keymap | Drawer-marker typing assist checks physical fence boundaries before editing. It uses an input handler and keymaps with no decorations and no update listener. | Task-structure typing; behavioral, not a mark renderer. |

## Structural and behavioral exceptions

- `Today`, snooze, progress, unblocked, task-link, event-time, and block-mark
  decorations are selection independent. Their update predicates must not grow a
  selection-only rebuild during later migrations.
- A document-wide lookup is justified only when offscreen context can change visible
  output: task ownership forests, section/fence boundaries, same-note block/task targets,
  or layout-producing card ownership. Cache it once per document and index row access;
  do not rebuild it once per provider call.
- View-specific file paths, selection ranges, visible spans, source/Live Preview mode,
  metadata, config, theme, and clock state are not document facts. Keep each scoped to
  its current owner and refresh through its existing effect or event.
- Card replacements, cabinet absorption, folds, title/frontmatter ownership, Find
  reveal, and rails can change layout. Their owner must demonstrate stable geometry and
  reveal behavior before changing a structural refresh.
- Card-host selection disposition (`bob-cli-s9.15.1.7`): the record sheet's walk-line
  reveal is the only card-host output that changes with the cursor, and it rebuilds
  only on boundary crossings. Every other card host, catalog, header, banner, and
  title/frontmatter path is selection independent; the remaining selection listeners
  are behavioral (daily-location capture, settle intent, navigation state, keymaps)
  and stay owned by their behavior, not by any mark renderer.
- This inventory is a migration map, not permission to change a renderer's grammar,
  appearance, refresh contract, or note bytes for speed.

## Acceptance coverage

`scripts/test-bob-conflicts-performance.cjs` times the Bob Conflicts marks on a
20,000-line note, with nothing open and with ten conflicts open. A keystroke and a cursor
move together may cost 0.1 ms and 0.5 ms, and placing ten ghosts when the note opens 60 ms.

`scripts/test-bob-sase-performance.cjs` times the registered Bob SASE
extension and suggestion guard on 2,020 task lines with and without a
task-owned fence, then narrows and repaints a held 1,700-row completion list.
The test applies the 12.5 ms typing ceiling to the best of seven 20-edit
batches after three warmups. The list uses stand-in menu elements, so it
reports the time with and without them and leaves layout to real Obsidian. It checks that selection changes reuse the
highlight field, that cards react to fence crossings and that semantic
marks survive a burst of edits. Run `npm run test:e2e:sase` for Source,
Live Preview and Reading View checks in both themes with a fake server and
an isolated Obsidian vault. Set `BOB_SASE_LOOK_DIR` to save screenshots of
the cards and the completion menu. The script names the stage that failed,
bounds each one, and stops every process it started. It keeps the scratch
app off the desktop bus, where a stuck keyring can freeze Obsidian before
plugins load. The checks cover folding, badges, ordinary code blocks and
exact click positions after an emoji and inside a bullet fence. Live Preview also
exercises Vim insert mode, completion keys after `#`, vault tag suggestions
in prose, snippet tabstops, spacer collapse, and quick fixes through both
the command and the hover card. The menu checks run in both editor modes
and cover its colors, fixed size, placement near an edge and under a
wrapped token, movement past row 100, and typing before the server is
ready. New recipe openers are typed as individual key events, with backtick
pairing and Vim each on and off. The script also reports the time per edit
for 1,700 held rows with real layout.

`scripts/test-editor-update-cpu-performance.cjs` builds its historical timing
composition after bob-chips settles, preserving `chips:livePreview` in typing, cursor,
selection, and viewport timing. Task drawer and anatomy stay outside this legacy
comparison and are measured under separate expanded ceilings. The expanded workload runs
bob-ledger-tools' production `onload()` and times every registered extension named in
`EXPANDED_HOTSPOTS` (factory output) or `EXPANDED_HOST_HOTSPOTS` (card-host, catalog,
and cabinet registrations keyed by setup method and kind), including StateFields such
as the Gaps ghost rows. The expanded fixture
records provider identities and painted output,
then checks shared document facts, selection-only updates, viewport movement, and
decoration reuse. Its daily note carries timed ledger rows and a `## Gaps` section with
noted, covered, and needs-note rows plus a ghost row, seeded from a stubbed Day Strip
stats report; the gate asserts the painted classes, the block ghost, and that typing
outside the section and viewport moves carry the memoized parse instead of reparsing.

A coverage guard runs the production `onload()` of bob-ledger-tools and bob-chips and
fails when a registered editor extension is in neither hotspot list nor the commented
`UNMEASURED_EDITOR_EXTENSIONS` exemption list. The exemptions are behavioral update
listeners, a blur handler, keymaps, and the effect-armed copy-chip flash field; none
builds decorations on a document, viewport, or selection update. Each records its
production registration count, so adding a registration under an exempt identity also
fails until it is timed or deliberately exempted. Provider-specific test files remain the
source of representative output for renderer states that require explicit mail,
clock, task, or relation data.
The [profiler guide](profiler.md) records the CPU measurement method and real-Obsidian
acceptance commands.

## Big notes, whole and split

An idea note would hold a large note's parked tasks. The
[profiler's `--big-note` mode](profiler.md) times what that saves. These runs were on
athena on 2026-12-31 with 10,074 notes, Obsidian 1.16.2, and `-r 8 -w 2`. Each note's two
builds ran at the same time, with a load of 22 to 32 on 64 CPUs. "Before" is `dca065f1`,
and "after" adds the faster settle pass below. Values are medians in milliseconds.

| `sase`: 1,261 lines, 80 parked; split 619 lines | Before, whole / split | After, whole / split |
| --- | ---: | ---: |
| Typing: key to screen | 118 / 88 | 108 / 78 |
| Typing: editor updates per key | 114 / 82 | 103 / 72 |
| Saving: key to written | 3 / 3 | 3 / 3 |
| Saving: key to indexed | 338 / 256 | 335 / 257 |
| Saving: long tasks in the 4 s after | 421 / 336 | 436 / 334 |
| Alt+P: key to screen | 325 / 257 | 314 / 245 |
| Alt+P: editor updates in the 4 s after | 716 / 504 | 705 / 495 |
| Alt+P: long tasks in the 4 s after | 863 / 627 | 1,031 / 648 |

| `bob`: 1,038 lines, 72 parked; split 436 lines | Before, whole / split | After, whole / split |
| --- | ---: | ---: |
| Typing: key to screen | 103 / 74 | 95 / 71 |
| Typing: editor updates per key | 98 / 66 | 90 / 64 |
| Saving: key to written | 3 / 2 | 3 / 3 |
| Saving: key to indexed | 307 / 259 | 320 / 257 |
| Saving: long tasks in the 4 s after | 358 / 363 | 354 / 353 |
| Alt+P: key to screen | 289 / 231 | 270 / 228 |
| Alt+P: editor updates in the 4 s after | 644 / 434 | 541 / 430 |
| Alt+P: long tasks in the 4 s after | 682 / 580 | 629 / 593 |

Splitting saves about 25 to 30 ms per typed key and 40 to 70 ms per roll. Writing the file
takes 3 ms either way, but the note is indexed 50 to 80 ms sooner.

**Some rolls freeze the whole note.** A few seconds of work follow every roll, and in about
one roll in ten the page then stops for about 17 s on `sase` and 6 s on `bob`. Both builds
do it. The worst split sample was 4 s. On `sase`, a CPU profile puts 17 of 20 busy seconds in
`mirrorMentionHandEdit` in bob-navigation-hotkeys: `findTaskLineByTrailingBlockId` reads the
whole note again for each of its lines. Medians hide this, so read the worst sample too.

### After the whole feature landed

The same runs on 2027-01-01, on `9e2d4476` with the Ideas row and the settings row in
place: 10,172 notes, load about 31 on 64 CPUs, both notes at the same time. Medians in
milliseconds:

| Whole / split | `sase`: 1,226 / 636 lines, 74 parked | `bob`: 943 / 333 lines, 73 parked |
| --- | ---: | ---: |
| Typing: key to screen | 119 / 78 | 99 / 71 |
| Typing: editor updates per key | 115 / 74 | 94 / 65 |
| Saving: key to written | 4 / 2 | 3 / 3 |
| Saving: key to indexed | 370 / 272 | 318 / 253 |
| Alt+P: key to screen | 315 / 228 | 280 / 221 |
| Alt+P: editor updates in the 4 s after | 720 / 439 | 648 / 402 |
| Alt+P: long tasks in the 4 s after | 1,010 / 592 | 5,751 / 585 |

Splitting still saves 30 to 40 ms per typed key and 60 to 90 ms per roll. The long freezes
after a roll showed up on the whole notes only: up to 11 s on `sase`, and in most rolls on
`bob`. The worst split sample was 1.2 s.

### The settle pass

`taskSettleNote` and `taskAnatomyNoteModel` each read the whole note. On apollo with Node
24.15.0, medians in milliseconds over three alternating runs of 40 calls:

| Note | Settle, before → after | Anatomy, before → after | Together |
| --- | ---: | ---: | ---: |
| `sase` | 16.8 → 7.8 | 13.9 → 7.6 | 30.7 → 15.4 |
| `bob` | 12.1 → 5.4 | 11.4 → 4.8 | 23.5 → 10.2 |

A line is now parsed once per pass instead of once per reader, plain text skips the tests
for rows Bob writes, and trailing blanks are trimmed without a backtracking pattern. Nothing
is kept between passes. The two builds gave equal results for every vault note with tasks,
for a fifth of the others, and for randomly edited copies: 4,869 texts, each in all three
section layouts.

## Same-harness baseline comparison

Run typing and cursor comparisons on one harness for both trees. Archive the pre-epic
baseline `52934af1650fbb01060701047cf6e42ec8239ffd` into a private temporary directory
outside every repository, initialize and commit it there so the harness has a stable
`git rev-parse HEAD`, then copy in the candidate CPU gate and
`scripts/cpu-work-perf-support.cjs` under distinct filenames. Rewrite the copied gate's
helper import and copy the existing `node_modules` tree. Run only the legacy timing test
(`--test-name-pattern='synthetic editor updates fit CPU budgets'`) on baseline and
candidate, interleaved, for at least three rounds on each runtime (`node` and
`/usr/bin/node`). Record load, source SHA (or scratch SHA plus working-diff hash), and
typing and cursor best/median values. Never commit the baseline tree or profiles.

## Current cross-host expanded calibration

The expanded ceilings were recalibrated for `bob-cli-s9.19.5` after the workload moved
to production `onload()` and gained the Gaps painter, card hosts, catalogs, and the
note-ready heading. That workload times 58 of 68 production registrations; the
earlier 1.5 ms selection ceiling then failed one unchanged-tree athena run at
1.55 ms. The legacy ceilings and their calibration below are unchanged.

Every sample ran the full gate file with three warmups and seven batches of 20
operations. The fixture was 2,020 daily lines plus 127 bank lines. Trees and runtimes:

- **Base tree.** bob-plugins `0fd09b571dca385612b66b75bd7a30b8a0e85254` plus this
  phase's uncommitted diff (digest `864a82dc2417`), before the ceilings were edited.
- **Final tree.** The same diff rebased onto
  `2293a177e1f1f738e3b70b8df3af2c8af80b00ff` (digest `b461ead846a9`), with the new
  ceilings. The three intervening commits change only the reference-reparent picker.
- **Digests.** Each digest is the first 12 hex digits of the SHA-256 of
  `git diff HEAD --binary` plus untracked files.
- **Athena (64 CPUs).** Node 22.14.0 from nvm, timed with `process.cpuUsage()`.
- **Apollo (16 vCPUs), base tree.** Each apollo run used a temporary `rsync` copy
  without `.git` or `node_modules`, then `npm ci`. For the base tree, the copy carried
  athena's Node 22.14.0 binary and npm 11.4.2 (`process.cpuUsage()`).
- **Apollo, final tree.** This copy used apollo's own nvm Node 24.15.0 and npm 11.12.1,
  the runtime its interactive shells and agents use; its system `/usr/bin/node` is
  18.19.1. On Node 23.9 and later, the gate times only the main thread through
  `process.threadCpuUsage()`.
- **Copy checks.** Each copy's files and `node_modules` hashed identically to athena's.
  `EDITOR_GATE_SOURCE_SHA` supplied the source identity, and the copies were deleted
  afterward.

A sample counts only when the one-minute load is below 5 at run start and run
end. Background jobs pushed apollo's first three base-tree attempts to loads of
14.3–22.7, with expanded typing bests of 71.14–84.38 ms. Those attempts were rejected.
Accepted runs started only after the load stayed below 5 for 20 seconds.

Each expanded cell shows best / median / p95 in milliseconds per operation (best
equals min). For base-tree rows, "Result" reports the gate under the old ceilings; for
final-tree rows, under the new ceilings.

| Host, runtime, tree | Run | Typing | Cursor + scroll | Selection | Viewport | Legacy typing / cursor best | Load start → end | Result |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| athena, 22.14.0, base | 1 | 36.99 / 38.42 / 46.41 | 26.04 / 28.30 / 29.49 | 1.55 / 1.69 / 1.83 | 25.59 / 26.32 / 27.90 | 7.18 / 3.46 | 2.02 → 2.19 | selection over 1.5 |
| athena, 22.14.0, base | 2 | 38.29 / 39.87 / 49.11 | 25.70 / 26.54 / 28.49 | 1.43 / 1.48 / 1.56 | 25.20 / 25.97 / 27.34 | 7.18 / 3.64 | 2.19 → 2.30 | PASS |
| athena, 22.14.0, base | 3 | 37.05 / 38.93 / 45.94 | 26.08 / 27.56 / 31.85 | 1.43 / 1.52 / 1.70 | 24.80 / 26.17 / 26.79 | 7.26 / 3.49 | 2.30 → 2.41 | PASS |
| apollo, 22.14.0, base | 1 | 57.53 / 61.70 / 72.85 | 41.32 / 44.36 / 46.37 | 2.53 / 3.43 / 4.03 | 42.28 / 42.56 / 46.10 | 12.06 / 5.94 | 3.16 → 3.20 | expanded over |
| apollo, 22.14.0, base | 2 | 57.67 / 62.20 / 70.64 | 42.94 / 47.51 / 63.46 | 2.66 / 2.89 / 3.07 | 43.79 / 46.38 / 48.26 | 12.68 / — | 2.94 → 3.35 | expanded and legacy typing over |
| apollo, 22.14.0, base | 3 | 58.13 / 62.20 / 77.73 | 41.52 / 42.83 / 44.49 | 2.69 / 2.94 / 3.05 | 42.68 / 44.35 / 45.09 | 12.71 / — | 3.68 → 3.85 | expanded and legacy typing over |
| athena, 22.14.0, final | 1 | 37.13 / 38.95 / 43.65 | 25.29 / 27.26 / 28.75 | 1.40 / 1.47 / 1.61 | 25.56 / 25.95 / 27.73 | 7.30 / 3.41 | 2.77 → 2.75 | PASS |
| athena, 22.14.0, final | 2 | 37.81 / 40.45 / 46.82 | 26.70 / 27.98 / 29.78 | 1.53 / 1.69 / 1.77 | 25.19 / 27.14 / 27.62 | 6.58 / 3.52 | 2.40 → 2.93 | PASS |
| athena, 22.14.0, final | 3 | 35.40 / 40.39 / 44.80 | 25.91 / 27.43 / 32.55 | 1.45 / 1.48 / 1.58 | 25.26 / 25.95 / 26.91 | 7.27 / 3.44 | 2.60 → 3.13 | PASS |
| apollo, 24.15.0, final | 1 | 49.65 / 52.33 / 61.87 | 38.47 / 39.30 / 41.23 | 2.40 / 2.64 / 3.40 | 37.31 / 39.30 / 41.66 | 9.09 / 5.05 | 2.07 → 2.06 | PASS |
| apollo, 24.15.0, final | 2 | 47.86 / 51.57 / 54.15 | 37.47 / 38.71 / 39.85 | 2.45 / 2.60 / 2.90 | 36.99 / 40.52 / 45.87 | 9.20 / 5.18 | 1.83 → 2.51 | PASS |
| apollo, 24.15.0, final | 3 | 49.57 / 53.39 / 60.02 | 37.50 / 42.40 / 47.92 | 2.30 / 2.64 / 3.70 | 36.56 / 38.80 / 48.38 | 10.09 / 5.85 | 2.54 → 3.20 | PASS |

The legacy typing check failed on apollo base-tree runs 2 and 3 before it logged a
cursor value. Their legacy typing bests come from the failure messages.

Each ceiling is the maximum best over all twelve accepted samples. The Node 22.14.0
apollo samples set every maximum.

| Expanded workload | Athena max (6 runs) | Apollo 22.14.0 max | Apollo 24.15.0 max | Calculation | Old ceiling | New ceiling |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Typing | 38.29 ms | 58.13 ms | 49.65 ms | 58.13 × 1.25 = 72.6625 | 47.5 ms | 73 ms |
| Cursor + scroll | 26.70 ms | 42.94 ms | 38.47 ms | 42.94 × 1.25 = 53.675 | 34.5 ms | 54 ms |
| Selection | 1.55 ms | 2.69 ms | 2.45 ms | 2.69 × 1.25 = 3.3625 | 1.5 ms | 3.5 ms |
| Viewport | 25.59 ms | 43.79 ms | 37.31 ms | 43.79 × 1.25 = 54.7375 | 34 ms | 55 ms |

On the same Node 22.14.0 runtime and base tree, apollo ran 1.5–1.7× slower than
athena. Under the new ceilings, apollo's own Node 24.15.0 has 1.4–1.5× headroom,
which leaves room for the agent load behind the earlier apollo cursor + scroll
failure. Athena has 1.9–2.3× headroom. The legacy ceilings stay athena-calibrated:
they passed all three apollo Node 24.15.0 runs but failed two of three base-tree runs
under the copied Node 22.14.0 binary. The coverage guard counted 68 production
registrations, 58 of them timed, on both trees.

### Gaps-section per-op cost

`createGapSectionPaintExtension` (row painter plus ghost-row StateField) was measured
alone on athena with Node 22.14.0 and the same 2,020-line daily fixture. Base
`0fd09b57` and this phase's candidate ran interleaved for three rounds, 20 operations
per batch. Values are milliseconds per operation; ranges span the rounds.

| Workload | Base min / median | Candidate min / median |
| --- | ---: | ---: |
| Typing outside the section | 5.9 / 6.4–6.6 | 0.36–0.40 / 0.46–0.61 |
| Typing inside the section | 5.8–6.1 / 6.26–6.30 | 0.92–1.06 / 1.17–1.26 |
| Cursor + scroll | 2.7 / 2.80–2.87 | 0.12 / 0.13–0.24 |
| Viewport only | 2.7 / 2.77–2.83 | 0.10 / 0.11–0.13 |

Before this phase, the line-record scan behind the parse searched for `\r` from every
line start. On a note without carriage returns, each search ran to the end of the
note, which made the parse quadratic: about 2.7 ms of 2.8 ms per parse. The base
painter also reparsed and rebuilt the ribbon on every rebuild, which ran on each
document edit and viewport move. Now the scan is linear,
and `278ea` carries the parse across unrelated edits. The gate's `[gap-section]`
diagnostic logs medians for every accepted run that reached it; base-tree athena run 1
stopped at its selection assertion. Values are ranges over those runs, in
milliseconds per operation.

| Workload | Athena, 22.14.0 (5 runs) | Apollo, 24.15.0 (3 runs) |
| --- | ---: | ---: |
| Typing outside the section | 0.22–0.28 | 0.25–0.30 |
| Typing inside the section | 1.01–1.11 | 1.15–1.45 |
| Cursor + scroll | 0.11–0.81 | 0.15–0.25 |
| Viewport only | 0.10–0.21 | 0.10–0.15 |

In every run, the counters record 200 carried parses (typing outside), 206 fresh
parses (typing inside plus view setup), 806 same-document hits, and no ribbon
rebuilds.

## Earlier single-runtime CPU calibration (superseded)

The Node 22-only measurements in this section are retained as history. The
current expanded ceilings come from the cross-host calibration above; the legacy
ceilings come from the cross-runtime samples below.

Three unchanged-tree runs were collected on athena at plugin SHA
`33490e2e64e2d69011af008809572895b8f1be5a`, Node `v22.14.0`, 64 CPUs, and
`process.cpuUsage()`. The checkout SHA and clean status were identical before
and after. The run-start 1-minute load values were 4.43, 4.27, and 4.21
(the gate requires below 5). Each workload used three warmups and seven
measured batches of 20 operations. Historical fixtures used a 2,000-line
daily note with 180 chips plus a 127-line bank note; expanded fixtures used
2,008 daily lines plus 127 bank lines, with home and far visible ranges.

Historical results are best-of-batch gate inputs; selection and viewport
medians/p95 remain diagnostic. Values are milliseconds per operation.

| Run | Typing best / median / p95 | Cursor + scroll best / median / p95 | Selection median / p95 | Viewport median / p95 | First use, extensions + daily update | Load: run-start; test 1/5/15m |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 9.83 / 10.60 / 18.91 | 3.04 / 3.23 / 3.79 | 0.31 / 0.60 | 3.09 / 3.84 | 60.38 ms | 4.43; 4.0 / 5.3 / 4.7 |
| 2 | 9.48 / 11.85 / 14.14 | 3.22 / 3.41 / 4.48 | 0.33 / 0.70 | 3.32 / 3.93 | 54.72 ms | 4.27; 4.1 / 5.3 / 4.7 |
| 3 | 10.06 / 11.50 / 16.16 | 3.10 / 3.43 / 3.73 | 0.34 / 0.48 | 3.28 / 4.06 | 60.62 ms | 4.21; 4.2 / 5.2 / 4.7 |

At that earlier calibration, the historical ceilings used `max(run best) ×
1.25`, rounded up to 0.5 ms:
typing is `10.06 × 1.25 = 12.575 → 13 ms`; cursor plus scroll is
`3.22 × 1.25 = 4.025 → 4.5 ms`. Both remain below the previous 14 ms
ceilings. The legacy workload passed, so this calibration did not trigger a
hotspot change.

The expanded workload is budgeted separately with the same formula. Each
cell reports min / best / median / p95, in milliseconds per operation.

| Run | Typing | Cursor + scroll | Pure selection | Viewport only | First use: typing / selection / viewport / cursor + scroll |
| --- | --- | --- | --- | --- | --- |
| 1 | 37.27 / 37.27 / 40.01 / 43.06 | 21.66 / 21.66 / 22.21 / 23.24 | 0.96 / 0.96 / 1.04 / 1.24 | 21.38 / 21.38 / 22.80 / 26.17 | 122.67 / 54.73 / 76.96 / 75.33 ms |
| 2 | 35.94 / 35.94 / 39.30 / 42.22 | 22.04 / 22.04 / 22.77 / 24.88 | 0.87 / 0.87 / 0.96 / 1.03 | 20.97 / 20.97 / 22.68 / 23.90 | 112.89 / 53.84 / 74.44 / 73.88 ms |
| 3 | 33.98 / 33.98 / 38.50 / 45.43 | 21.53 / 21.53 / 22.53 / 23.04 | 0.83 / 0.83 / 0.94 / 1.05 | 21.52 / 21.52 / 22.30 / 24.28 | 114.24 / 57.55 / 74.80 / 73.92 ms |

The earlier expanded best-of-batch ceilings were typing 47 ms, cursor plus
scroll 28 ms, pure selection 1.5 ms, and viewport-only 27 ms. These are
enforced separately from the historical 13 ms and 4.5 ms ceilings; first-use
costs are reported but are not steady-state budgets.

The expanded movement counters stayed at one initial full-text materialization
and 2,008 common-line scans. Selection reported 59 provider evaluations and
one unaffected-decoration reuse; viewport reported 82 provider evaluations
and one reuse. Assertions compare movement counters with the initial snapshot:
selection adds no materialization or common-line scan, viewport adds no
materialization and stays within one scan per daily line, and
selection-independent providers retain their decoration objects.

## Cross-runtime calibration and bundle deltas

The legacy ceilings below remain current. The expanded rows of the final ceiling table
are superseded by the cross-host expanded calibration above.

The final same-harness comparison and unchanged-tree calibration ran on athena
with 64 CPUs, `process.cpuUsage()`, three warmups, and seven measured batches
of 20 operations. Node 22.14.0 was `/home/alex/.config/nvm/versions/node/v22.14.0/bin/node`;
Node 20.19.2 was `/usr/bin/node`. Both use the same 2,000-line daily note
(180 chips) and 127-line bank note. Expanded runs use 2,008 daily lines plus
127 bank lines. All accepted run-start and run-end one-minute loads were below
5. The first Node 22 baseline attempt (4.94 to 5.45) was rejected by the load
guard and retried; it is not included below.

The candidate source was clean at SHA
`d8f17974fae271e9b055e9e29707125b33c1e08f`; its working-diff SHA-256 was the
empty-diff digest `e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855`.
The complete baseline-to-source diff SHA-256 was
`d607d2684f73bfc2bd387ad7f348127d5d9e5a0f41c7d3b1ae10398f02a7e779`.
Baseline source SHA: `52934af1650fbb01060701047cf6e42ec8239ffd`;
baseline scratch SHA: `c651833a2697865f25887623d4233a8fd1fc8253`;
candidate scratch SHA: `9314a096e989ff3cdd81884812229daf46ddc979`.
The scratch trees contained the copied CPU gate and helper under distinct
filenames and a copied `node_modules` tree.

| Runtime | Round | Baseline load start → end | Candidate load start → end | Typing best, baseline → candidate | Cursor + scroll best, baseline → candidate |
| --- | ---: | ---: | ---: | ---: | ---: |
| Node 22.14.0 | 1 | 4.70 → 4.68 | 4.68 → 4.71 | 9.83 → 8.38 ms | 12.26 → 4.03 ms |
| Node 22.14.0 | 2 | 4.59 → 4.57 | 4.57 → 4.37 | 10.67 → 10.36 ms | 12.29 → 4.14 ms |
| Node 22.14.0 | 3 | 4.55 → 4.06 | 4.06 → 3.97 | 10.80 → 9.07 ms | 11.76 → 4.13 ms |
| Node 20.19.2 | 1 | 4.71 → 4.64 | 4.64 → 4.59 | 12.55 → 11.14 ms | 13.25 → 4.86 ms |
| Node 20.19.2 | 2 | 4.37 → 4.60 | 4.60 → 4.55 | 12.67 → 11.18 ms | 13.65 → 4.80 ms |
| Node 20.19.2 | 3 | 3.97 → 3.67 | 3.67 → 3.70 | 13.09 → 11.00 ms | 13.75 → 4.64 ms |

| Runtime | Typing mean, baseline → candidate | Cursor + scroll mean, baseline → candidate | Cursor + scroll improvement |
| --- | ---: | ---: | ---: |
| Node 22.14.0 | 10.433 → 9.270 ms | 12.103 → 4.100 ms | 66.13% |
| Node 20.19.2 | 12.770 → 11.107 ms | 13.550 → 4.767 ms | 64.82% |

Candidate typing means are lower on both runtimes. Baseline rows report
`GATE_FAILURE` because the then-current legacy typing and cursor ceilings
rejected the baseline timings; candidate rows passed. The paired samples
remain valid measurements. The accepted windows above all satisfy the load
guard.

| Runtime | Sample | Typing best | Cursor best | Expanded typing best | Expanded cursor + scroll best | Expanded selection best | Expanded viewport best | Load start → end | Result |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| Node 22.14.0 | 1 | 7.14 | 3.87 | 35.70 | 25.61 | 0.90 | 24.93 | 3.70 → 4.03 | PASS |
| Node 22.14.0 | 2 | 7.38 | 3.89 | 34.81 | 24.38 | 0.87 | 24.49 | 4.03 → 3.87 | PASS |
| Node 22.14.0 | 3 | 7.23 | 3.82 | 35.39 | 25.09 | 0.93 | 24.43 | 3.87 → 3.97 | PASS |
| Node 20.19.2 | 1 | 9.18 | 4.59 | 36.79 | 26.38 | 1.07 | 27.14 | 3.97 → 4.27 | PASS |
| Node 20.19.2 | 2 | 9.97 | 5.00 | 37.73 | 26.24 | 1.09 | 25.51 | 4.27 → 3.99 | PASS |
| Node 20.19.2 | 3 | 9.71 | 4.87 | 37.09 | 27.31 | 1.06 | 26.44 | 3.99 → 3.74 | PASS |

The final ceilings use the maximum run-best across all six samples for each
workload, multiplied by 1.25 and rounded up to 0.5 ms. Legacy typing remains
below 14 ms.

| Workload | Maximum run-best | Calculation | Gate ceiling |
| --- | ---: | ---: | ---: |
| Legacy typing | 9.97 ms | 9.97 × 1.25 = 12.4625 | 12.5 ms |
| Legacy cursor | 5.00 ms | 5.00 × 1.25 = 6.25 | 6.5 ms |
| Expanded typing | 37.73 ms | 37.73 × 1.25 = 47.1625 | 47.5 ms |
| Expanded cursor + scroll | 27.31 ms | 27.31 × 1.25 = 34.1375 | 34.5 ms |
| Expanded selection | 1.09 ms | 1.09 × 1.25 = 1.3625 | 1.5 ms |
| Expanded viewport | 27.14 ms | 27.14 × 1.25 = 33.925 | 34 ms |

The five generated plugin bundles changed from baseline source SHA
`52934af1650fbb01060701047cf6e42ec8239ffd` to the historical A/B candidate
build below, built at source SHA
`d8f17974fae271e9b055e9e29707125b33c1e08f`. The final build inventory after
the later daily-context and Track Card changes is recorded in the next section.
The per-bundle deltas sum to 734,409 bytes. The ledger-tools increase is
split by first-parent commits: +124,796 bytes from commits tagged to
`bob-cli-s9.15.1` and +341,689 bytes from concurrent work, totaling +466,485
bytes. This updates the earlier split at the prior audit cutoff.

| Bundle | Baseline bytes | Candidate bytes | Delta |
| --- | ---: | ---: | ---: |
| `bob-chips/main.js` | 415,574 | 445,385 | +29,811 |
| `bob-command-mode/main.js` | 409,816 | 418,200 | +8,384 |
| `bob-ledger-tools/main.js` | 8,590,547 | 9,057,032 | +466,485 |
| `bob-navigation-hotkeys/main.js` | 5,486,739 | 5,650,212 | +163,473 |
| `task-status-cycler/main.js` | 1,589,421 | 1,655,677 | +66,256 |
| **Total** | **16,492,097** | **17,226,506** | **+734,409** |

| Bundle | Baseline SHA-256 | Candidate SHA-256 |
| --- | --- | --- |
| `bob-chips/main.js` | `5e2a8664f6129a929f8cebf0255c72cbc9c748c3323bde1f2ea24a64b753cd57` | `4448e144b25b32f1f73a178a923331e0a1586af111bf17be270f623087a91b7f` |
| `bob-command-mode/main.js` | `83d5934e8c52a3bfcf4cc60ac4cfec73310557db1c2fb0b5227089cd3189247b` | `b498724817c3638d66b1734600b778cd9e5d07894c89f6975228e8eae299ae34` |
| `bob-ledger-tools/main.js` | `8564ae5ce4c7d02de7c9e5b81e90d44159d9de466b524f41b0339b4535c9eefe` | `2b1b57cbf06544254f6c1475fc575cff610adbdc997b3dfcd3c27d174ffea5e0` |
| `bob-navigation-hotkeys/main.js` | `e63fd02feded99358663c748a228253b1288d6b4d8cd02f6243843999c4876fd` | `e06eb0e015699297b66c31c8fc9cacab9a27e272bfd7cd81bd282df66d3c4c26` |
| `task-status-cycler/main.js` | `c6674ea63dc4697dae6b488e701f11476272c60da7a57f99040cfdb4414f1d1a` | `524d2af472c3f43aed1bb5f1da5d7b43f106c58b60baeb1a3ee433cbc63db036` |

The expanded movement counters remained bounded: one initial full-text
materialization and 2,008 common-line scans; selection used 59 provider
evaluations and one unaffected-decoration reuse; viewport used 82 provider
evaluations and one reuse.

## Final built bundle inventory

The final build below was produced from bob-plugins source SHA
`a94ea879e01a8a31aaff58c7f3dd053c4ab3a4ba`. The preceding A/B tables remain
historical evidence from their recorded source SHA. Since that candidate, the
ledger-tools bundle grew by 71,164 bytes: commit `70f4eb10` adds 69,504 bytes
for the stored Track Card, and the other intervening editor updates account for
the remaining 1,660 net bytes. The final ledger-tools bundle remains 85,646
bytes below its 9,213,842-byte ceiling in `scripts/plugin-bundle-budgets.json`.

| Bundle | Final bytes | Final SHA-256 |
| --- | ---: | --- |
| `bob-chips/main.js` | 445,385 | `4448e144b25b32f1f73a178a923331e0a1586af111bf17be270f623087a91b7f` |
| `bob-command-mode/main.js` | 418,200 | `b498724817c3638d66b1734600b778cd9e5d07894c89f6975228e8eae299ae34` |
| `bob-ledger-tools/main.js` | 9,128,196 | `c4ebce85dd0724a0469fca3a3f125ae932f0e99984ade49e102b2bec97ce5853` |
| `bob-navigation-hotkeys/main.js` | 5,650,212 | `e06eb0e015699297b66c31c8fc9cacab9a27e272bfd7cd81bd282df66d3c4c26` |
| `task-status-cycler/main.js` | 1,655,677 | `524d2af472c3f43aed1bb5f1da5d7b43f106c58b60baeb1a3ee433cbc63db036` |
| **Total** | **17,297,670** | — |

The final sizes and hashes are the deployment comparison inventory for this
source SHA. The post-sync startup smoke report records whether the deployed
files matched these values.

## Reviewed ceiling changes

`bob-sase` outgrew its 81,958-byte ceiling in two steps, and commit `88d01ee4` raised it
for both, to 117,238 bytes under the same `ceil(bytes * 1.05)` policy. Later changes to
the ceiling are in the history of `scripts/plugin-bundle-budgets.json`.

- **Machine routing (`bob-cli-122`): 78,055 to 92,976 bytes.** Almost all of it landed in
  commit `d838d338` (79,052 to 93,002 bytes): the machine pill for a task's `sase` fence
  (`069p-task-sase-machine-pill.js`), the fence parser that reads `sase @<machine>`
  (`020-task-fences-twin.js`), and the machine badge on the recipe card (`069-card.js`).
- **Recipe menu (`bob-cli-133`): 92,976 to 111,655 bytes.** Commit `88d01ee4` reworked
  the completion menu.
