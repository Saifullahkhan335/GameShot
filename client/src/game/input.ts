// Keyboard + pointer-lock mouse input.
// `key`/`button` report held state; `pressed` reports a press that happened this frame
// (codes like "KeyR", "Digit1", "Mouse0", "WheelUp"). Call `endFrame()` once per frame.

export class Input {
  private keys = new Set<string>();
  private buttons = new Set<number>();
  private presses = new Set<string>();
  private mouse = { x: 0, y: 0 };
  locked = false;
  /** While true (e.g. typing in chat) game keys and buttons read as released. */
  blocked = false;

  constructor(private canvas: HTMLCanvasElement, onLockChange: (locked: boolean) => void) {
    addEventListener("keydown", (e) => {
      if (!this.locked || this.blocked) return;
      if (!e.repeat) this.presses.add(e.code);
      this.keys.add(e.code);
    });
    addEventListener("keyup", (e) => this.keys.delete(e.code));
    addEventListener("blur", () => this.releaseAll());
    addEventListener("mousemove", (e) => {
      if (!this.locked) return;
      this.mouse.x += e.movementX;
      this.mouse.y += e.movementY;
    });
    addEventListener("mousedown", (e) => {
      if (!this.locked) return;
      this.buttons.add(e.button);
      this.presses.add(`Mouse${e.button}`);
    });
    addEventListener("mouseup", (e) => this.buttons.delete(e.button));
    addEventListener("contextmenu", (e) => e.preventDefault());
    addEventListener(
      "wheel",
      (e) => {
        if (this.locked && e.deltaY !== 0) this.presses.add(e.deltaY > 0 ? "WheelDown" : "WheelUp");
      },
      { passive: true },
    );
    document.addEventListener("pointerlockchange", () => {
      this.locked = document.pointerLockElement === this.canvas;
      // Either way, start clean: the click that grabbed the pointer must not fire the gun
      this.releaseAll();
      onLockChange(this.locked);
    });
  }

  /** Rejects if the browser refuses (e.g. Chrome right after Esc, or without a click). */
  lock(): Promise<void> {
    try {
      const result = this.canvas.requestPointerLock() as unknown as Promise<void> | undefined;
      return Promise.resolve(result);
    } catch (e) {
      return Promise.reject(e);
    }
  }

  key(code: string) {
    return this.locked && !this.blocked && this.keys.has(code);
  }

  button(n: number) {
    return this.locked && !this.blocked && this.buttons.has(n);
  }

  pressed(code: string) {
    return this.presses.has(code);
  }

  consumeMouse() {
    const m = { ...this.mouse };
    this.mouse.x = this.mouse.y = 0;
    return m;
  }

  endFrame() {
    this.presses.clear();
  }

  releaseAll() {
    this.keys.clear();
    this.buttons.clear();
    this.presses.clear();
  }
}
