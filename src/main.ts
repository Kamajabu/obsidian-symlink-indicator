import {
	App,
	FileSystemAdapter,
	Menu,
	Plugin,
	PluginSettingTab,
	Setting,
	TAbstractFile,
	setIcon,
} from "obsidian";
import * as fs from "fs";
import * as path from "path";
import { exec } from "child_process";

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

interface SymlinkIndicatorSettings {
	showIcon: boolean;
	decorateChildren: "top-level" | "recursive";
}

const DEFAULT_SETTINGS: SymlinkIndicatorSettings = {
	showIcon: true,
	decorateChildren: "recursive",
};

// ---------------------------------------------------------------------------
// Symlink detection
// ---------------------------------------------------------------------------

interface SymlinkInfo {
	path: string;
	target: string | null; // null = broken
	broken: boolean;
}

function getBasePath(app: App): string | null {
	const adapter = app.vault.adapter;
	if (adapter instanceof FileSystemAdapter) {
		return adapter.getBasePath();
	}
	return null;
}

function isSymlink(absolutePath: string): boolean {
	try {
		return fs.lstatSync(absolutePath).isSymbolicLink();
	} catch {
		return false;
	}
}

function resolveTarget(absolutePath: string): { target: string | null; broken: boolean } {
	try {
		const target = fs.readlinkSync(absolutePath);
		const resolved = path.isAbsolute(target)
			? target
			: path.resolve(path.dirname(absolutePath), target);
		const broken = !fs.existsSync(resolved);
		return { target: resolved, broken };
	} catch {
		return { target: null, broken: true };
	}
}

/** Always scan recursively to find all symlinks at any depth in the vault */
function scanAllSymlinks(basePath: string): SymlinkInfo[] {
	const results: SymlinkInfo[] = [];

	function walk(dir: string, relative: string) {
		let entries: string[];
		try {
			entries = fs.readdirSync(dir);
		} catch {
			return;
		}
		for (const entry of entries) {
			if (entry.startsWith(".")) continue;
			const abs = path.join(dir, entry);
			const rel = relative ? `${relative}/${entry}` : entry;

			if (isSymlink(abs)) {
				const { target, broken } = resolveTarget(abs);
				results.push({ path: rel, target, broken });
				// Don't recurse into symlinked directories — they are external
				continue;
			}

			try {
				if (fs.statSync(abs).isDirectory()) {
					walk(abs, rel);
				}
			} catch {
				// ignore stat errors
			}
		}
	}

	walk(basePath, "");
	return results;
}

// ---------------------------------------------------------------------------
// Plugin
// ---------------------------------------------------------------------------

export default class SymlinkIndicatorPlugin extends Plugin {
	settings: SymlinkIndicatorSettings = DEFAULT_SETTINGS;
	private symlinks: Map<string, SymlinkInfo> = new Map();
	private observer: MutationObserver | null = null;
	private decorateTimeout: ReturnType<typeof setTimeout> | null = null;

	async onload() {
		await this.loadSettings();
		this.addSettingTab(new SymlinkIndicatorSettingTab(this.app, this));

		this.app.workspace.onLayoutReady(() => {
			this.refresh();
			this.startObserver();
		});

		this.registerEvent(this.app.workspace.on("layout-change", () => this.scheduleDecorate()));
		this.registerEvent(this.app.vault.on("create", () => this.refresh()));
		this.registerEvent(this.app.vault.on("delete", () => this.refresh()));
		this.registerEvent(this.app.vault.on("rename", () => this.refresh()));

		// Context menu — show for symlinks and items inside symlinked directories
		this.registerEvent(
			this.app.workspace.on("file-menu", (menu: Menu, file: TAbstractFile) => {
				const info = this.findSymlinkInfo(file.path);
				if (!info) return;

				if (info.target && !info.broken) {
					menu.addItem((item) => {
						item.setTitle("Reveal symlink target in Finder")
							.setIcon("folder-open")
							.onClick(() => {
								exec(`open -R "${info.target}"`);
							});
					});
				}

				menu.addItem((item) => {
					item.setTitle("Copy symlink target path")
						.setIcon("copy")
						.onClick(() => {
							const text = info.target ?? "(broken symlink)";
							navigator.clipboard.writeText(text);
						});
				});
			}),
		);
	}

	onunload() {
		this.stopObserver();
		this.removeDecorations();
		if (this.decorateTimeout) {
			clearTimeout(this.decorateTimeout);
		}
	}

	async loadSettings() {
		this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
	}

	async saveSettings() {
		await this.saveData(this.settings);
		this.refresh();
	}

	/** Find symlink info for a path, or check if any ancestor is a symlink */
	private findSymlinkInfo(filePath: string): SymlinkInfo | null {
		const direct = this.symlinks.get(filePath);
		if (direct) return direct;

		const parts = filePath.split("/");
		for (let i = parts.length - 1; i > 0; i--) {
			const ancestor = parts.slice(0, i).join("/");
			const info = this.symlinks.get(ancestor);
			if (info) return info;
		}
		return null;
	}

	/** Debounced decorate to avoid excessive DOM work */
	private scheduleDecorate() {
		if (this.decorateTimeout) {
			clearTimeout(this.decorateTimeout);
		}
		this.decorateTimeout = setTimeout(() => {
			this.decorate();
		}, 50);
	}

	/** Watch file explorer DOM for changes (folder expand/collapse) */
	private startObserver() {
		const leaves = this.app.workspace.getLeavesOfType("file-explorer");
		if (leaves.length === 0) return;

		this.observer = new MutationObserver(() => {
			this.scheduleDecorate();
		});

		for (const leaf of leaves) {
			this.observer.observe(leaf.view.containerEl, {
				childList: true,
				subtree: true,
			});
		}
	}

	private stopObserver() {
		if (this.observer) {
			this.observer.disconnect();
			this.observer = null;
		}
	}

	refresh() {
		this.scan();
		this.decorate();
	}

	private scan() {
		const basePath = getBasePath(this.app);
		if (!basePath) return;

		const results = scanAllSymlinks(basePath);
		this.symlinks.clear();
		for (const info of results) {
			this.symlinks.set(info.path, info);
		}
	}

	private decorateElement(el: Element, info: SymlinkInfo, includeTooltip: boolean) {
		// Skip if already decorated
		if (el.hasClass("symlink-indicator-link") || el.hasClass("symlink-indicator-broken")) {
			return;
		}

		if (info.broken) {
			el.addClass("symlink-indicator-broken");
		} else {
			el.addClass("symlink-indicator-link");
		}

		if (includeTooltip) {
			if (info.target) {
				el.setAttribute("aria-label", `→ ${info.target}`);
			} else {
				el.setAttribute("aria-label", "Broken symlink — target not found");
			}
			el.addClass("symlink-indicator-tooltip");
		}

		if (this.settings.showIcon) {
			const existing = el.querySelector(".symlink-indicator-icon");
			if (!existing) {
				const iconEl = createEl("span", { cls: "symlink-indicator-icon" });
				setIcon(iconEl, info.broken ? "link-2-off" : "link");
				const contentEl =
					el.querySelector(".nav-folder-title-content") ??
					el.querySelector(".nav-file-title-content");
				if (contentEl) {
					contentEl.before(iconEl);
				} else {
					el.prepend(iconEl);
				}
			}
		}
	}

	private decorate() {
		this.removeDecorations();

		const leaves = this.app.workspace.getLeavesOfType("file-explorer");
		if (leaves.length === 0) return;

		for (const leaf of leaves) {
			const container = leaf.view.containerEl;

			// 1. Decorate symlink entry points (always)
			for (const [symlinkPath, info] of this.symlinks) {
				const escapedPath = CSS.escape(symlinkPath);
				const titleEl =
					container.querySelector(`.nav-folder-title[data-path="${escapedPath}"]`) ??
					container.querySelector(`.nav-file-title[data-path="${escapedPath}"]`);

				if (titleEl) {
					this.decorateElement(titleEl, info, true);
				}
			}

			// 2. In recursive mode, also decorate all children inside symlinked dirs
			if (this.settings.decorateChildren === "recursive") {
				const allTitleEls = container.querySelectorAll(
					".nav-folder-title[data-path], .nav-file-title[data-path]",
				);
				for (const el of Array.from(allTitleEls)) {
					const dataPath = el.getAttribute("data-path");
					if (!dataPath) continue;
					// Skip symlink entry points (already decorated)
					if (this.symlinks.has(dataPath)) continue;

					// Check if inside a symlinked directory
					for (const [symlinkPath, info] of this.symlinks) {
						if (dataPath.startsWith(symlinkPath + "/")) {
							this.decorateElement(el, info, false);
							break;
						}
					}
				}
			}
		}
	}

	private removeDecorations() {
		const selectors = [
			".symlink-indicator-link",
			".symlink-indicator-broken",
			".symlink-indicator-tooltip",
		];

		for (const selector of selectors) {
			document.querySelectorAll(selector).forEach((el) => {
				el.removeClass("symlink-indicator-link");
				el.removeClass("symlink-indicator-broken");
				el.removeClass("symlink-indicator-tooltip");
				el.removeAttribute("aria-label");
			});
		}

		document
			.querySelectorAll(".symlink-indicator-icon")
			.forEach((el) => el.remove());
	}
}

// ---------------------------------------------------------------------------
// Settings tab
// ---------------------------------------------------------------------------

class SymlinkIndicatorSettingTab extends PluginSettingTab {
	plugin: SymlinkIndicatorPlugin;

	constructor(app: App, plugin: SymlinkIndicatorPlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	display(): void {
		const { containerEl } = this;
		containerEl.empty();

		new Setting(containerEl)
			.setName("Display icon")
			.setDesc("Show a link icon next to symlinked files and folders.")
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.showIcon)
					.onChange(async (value) => {
						this.plugin.settings.showIcon = value;
						await this.plugin.saveSettings();
					}),
			);

		new Setting(containerEl)
			.setName("Decoration depth")
			.setDesc(
				"Top-level: only symlink entry points. Recursive: symlinks and all their children.",
			)
			.addDropdown((dropdown) =>
				dropdown
					.addOption("top-level", "Symlinks only")
					.addOption("recursive", "Symlinks + children")
					.setValue(this.plugin.settings.decorateChildren)
					.onChange(async (value: string) => {
						this.plugin.settings.decorateChildren = value as
							| "top-level"
							| "recursive";
						await this.plugin.saveSettings();
					}),
			);
	}
}
