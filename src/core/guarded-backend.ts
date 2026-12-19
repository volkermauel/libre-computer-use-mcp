import type { ComputerUseConfig } from "./config.ts";
import { ApprovalStore, SafetyPolicy } from "./policy.ts";
import { ScreenshotCache, ElementCache, parseAccessibilityTree } from "./cache.ts";
import { TurnSession } from "./session.ts";
import type {
  AudioRecordingResult,
  BackendCapabilities,
  ClickElementInput,
  ClickInput,
  ComputerUseBackend,
  DragInput,
  GetWindowInput,
  GetWindowStateInput,
  LaunchAppInput,
  ListAppsApp,
  MoveInput,
  PasteInput,
  PerformSecondaryActionInput,
  PressKeyInput,
  ScrollInput,
  SelectTextInput,
  SetValueInput,
  StartAudioRecordingInput,
  TypeTextInput,
  ActivateWindowInput,
  WindowRef,
  WindowState,
} from "./types.ts";
import { ComputerUseError } from "./types.ts";

/**
 * Wraps a platform backend with computer-use safety, turn interruption, approval
 * and observation caches. The MCP layer stays transport-only.
 */
export class GuardedBackend implements ComputerUseBackend {
  readonly name: string;
  readonly session: TurnSession;
  readonly policy: SafetyPolicy;
  readonly screenshots: ScreenshotCache;
  readonly elements: ElementCache;
  readonly approvals: ApprovalStore;
  private turnCounter = 0;

  constructor(
    private readonly inner: ComputerUseBackend,
    private readonly config: ComputerUseConfig,
    options: {
      session?: TurnSession;
      policy?: SafetyPolicy;
      screenshots?: ScreenshotCache;
      elements?: ElementCache;
      approvals?: ApprovalStore;
    } = {},
  ) {
    this.name = inner.name;
    this.session = options.session ?? new TurnSession();
    this.policy = options.policy ?? new SafetyPolicy({ blockedExecutables: config.blockedExecutables });
    this.screenshots = options.screenshots ?? new ScreenshotCache();
    this.elements = options.elements ?? new ElementCache();
    this.approvals = options.approvals ?? new ApprovalStore();
  }

  capabilities(): BackendCapabilities {
    return this.inner.capabilities();
  }

  private guardSession(): void {
    this.session.assertActive();
    if (!this.session.state.active) {
      this.turnCounter += 1;
      this.session.beginTurn(`mcp-turn-${this.turnCounter}`, {
        home: this.config.interruptDir,
        interruptDir: this.config.interruptDir,
        conversationId: "mcp",
        turnId: `turn-${this.turnCounter}`,
      });
    }
  }

  private guardWindow(window: WindowRef, requireApproval = false): void {
    this.guardSession();
    this.policy.checkWindow(window);
    if (requireApproval || this.config.requireApproval) {
      this.approvals.assertApproved(window.app, true);
    }
  }

  private invalidateWindow(window: WindowRef): void {
    this.screenshots.deleteWindow(window);
    this.elements.invalidate(window);
  }

  private requireElement(window: WindowRef, index: number): void {
    this.elements.get(window, index);
  }

  async listApps(): Promise<ListAppsApp[]> {
    this.guardSession();
    return this.inner.listApps();
  }

  async listWindows(): Promise<WindowRef[]> {
    this.guardSession();
    return this.inner.listWindows();
  }

  async getWindow(input: GetWindowInput): Promise<WindowRef> {
    this.guardSession();
    const window = await this.inner.getWindow(input);
    this.policy.checkWindow(window);
    return window;
  }

  async launchApp(input: LaunchAppInput): Promise<void> {
    this.guardSession();
    this.policy.checkLaunch(input.app);
    this.approvals.assertApproved(input.app, this.config.requireApproval);
    await this.inner.launchApp(input);
  }

  async getWindowState(input: GetWindowStateInput): Promise<WindowState> {
    this.guardWindow(input.window);
    const state = await this.inner.getWindowState(input);
    this.policy.checkWindow(state.window);
    this.screenshots.deleteWindow(state.window);
    if (state.screenshots.length > 0) {
      this.screenshots.put(state.window, state.screenshots);
    }
    if (state.accessibility?.tree === undefined) {
      this.elements.invalidate(state.window);
    } else {
      this.elements.put(state.window, parseAccessibilityTree(state.accessibility.tree));
    }
    return state;
  }

  async click(input: ClickInput): Promise<void> {
    this.guardWindow(input.window);
    if (input.screenshotId !== undefined) {
      this.screenshots.get(input.window, input.screenshotId);
    }
    if (input.element_index === undefined && (input.x === undefined || input.y === undefined)) {
      throw new ComputerUseError("invalid_params", "click requires either element_index or x and y");
    }
    if (input.element_index !== undefined) {
      this.requireElement(input.window, input.element_index);
    }
    if ((input.click_count ?? 1) < 1) {
      throw new ComputerUseError("invalid_params", "click_count must be >= 1");
    }
    this.invalidateWindow(input.window);
    await this.inner.click(input);
  }

  async clickElement(input: ClickElementInput): Promise<void> {
    this.guardWindow(input.window);
    this.requireElement(input.window, input.element_index);
    this.invalidateWindow(input.window);
    await this.inner.clickElement(input);
  }

  async pressKey(input: PressKeyInput): Promise<void> {
    this.guardWindow(input.window);
    this.policy.checkKeyChord(input.key);
    this.invalidateWindow(input.window);
    await this.inner.pressKey(input);
  }

  async typeText(input: TypeTextInput): Promise<void> {
    this.guardWindow(input.window);
    this.invalidateWindow(input.window);
    await this.inner.typeText(input);
  }

  async scroll(input: ScrollInput): Promise<void> {
    this.guardWindow(input.window);
    if (input.screenshotId !== undefined) {
      this.screenshots.get(input.window, input.screenshotId);
    }
    this.invalidateWindow(input.window);
    await this.inner.scroll(input);
  }

  async drag(input: DragInput): Promise<void> {
    this.guardWindow(input.window);
    if (input.screenshotId !== undefined) {
      this.screenshots.get(input.window, input.screenshotId);
    }
    this.invalidateWindow(input.window);
    await this.inner.drag(input);
  }

  async setValue(input: SetValueInput): Promise<void> {
    this.guardWindow(input.window);
    this.requireElement(input.window, input.element_index);
    this.invalidateWindow(input.window);
    await this.inner.setValue(input);
  }

  async performSecondaryAction(input: PerformSecondaryActionInput): Promise<void> {
    this.guardWindow(input.window);
    this.requireElement(input.window, input.element_index);
    this.invalidateWindow(input.window);
    await this.inner.performSecondaryAction(input);
  }

  async activateWindow(input: ActivateWindowInput): Promise<void> {
    this.guardWindow(input.window);
    this.invalidateWindow(input.window);
    await this.inner.activateWindow(input);
  }

  async move(input: MoveInput): Promise<void> {
    this.guardWindow(input.window);
    if (input.screenshotId !== undefined) {
      this.screenshots.get(input.window, input.screenshotId);
    }
    await this.inner.move(input);
  }

  async paste(input: PasteInput): Promise<void> {
    this.guardWindow(input.window);
    this.invalidateWindow(input.window);
    await this.inner.paste(input);
  }

  async selectText(input: SelectTextInput): Promise<void> {
    this.guardWindow(input.window);
    if (input.screenshotId !== undefined) {
      this.screenshots.get(input.window, input.screenshotId);
    }
    this.invalidateWindow(input.window);
    await this.inner.selectText(input);
  }

  async endTurn(): Promise<void> {
    await this.inner.endTurn();
    this.screenshots.clear();
    this.elements.clear();
    this.session.endTurn();
  }

  async startAudioRecording(input: StartAudioRecordingInput): Promise<void> {
    this.guardSession();
    if (!this.config.audioEnabled) {
      throw new ComputerUseError(
        "unsupported",
        "computer audio recording is not enabled; set LIBRE_CUA_ENABLE_AUDIO=1",
      );
    }
    if (!this.inner.startAudioRecording) {
      throw new ComputerUseError("unsupported", "audio recording is not supported by this backend");
    }
    await this.inner.startAudioRecording(input);
  }

  async stopAudioRecording(): Promise<AudioRecordingResult> {
    this.guardSession();
    if (!this.inner.stopAudioRecording) {
      throw new ComputerUseError("unsupported", "audio recording is not supported by this backend");
    }
    return this.inner.stopAudioRecording();
  }

  async close(): Promise<void> {
    this.screenshots.clear();
    this.elements.clear();
    await this.inner.close?.();
  }
}
