// Keyboard + pointer-lock mouse input.

export class Input {
  private keys = new Set<string>();
  private mouse = { x: 0, y: 0 };
  private clicked = false;
  locked = false;

  constructor(private canvas: HTMLCanvasElement, onLockChange: (locked: boolean) => void) {
    addEventListener("keydown", (e) => this.keys.add(e.code));
    addEventListener("keyup", (e) => this.keys.delete(e.code));
    addEventListener("blur", () => this.keys.clear());
    addEventListener("mousemove", (e) => {
      if (!this.locked) return;
      this.mouse.x += e.movementX;
      this.mouse.y += e.movementY;
    });
    addEventListener("mousedown", (e) => {
      if (this.locked && e.button === 0) this.clicked = true;
    });
    document.addEventListener("pointerlockchange", () => {
      this.locked = document.pointerLockElement === this.canvas;
      if (!this.locked) this.keys.clear();
      onLockChange(this.locked);
    });
  }

  lock() {
    this.canvas.requestPointerLock();
  }

  key(code: string) {
    return this.locked && this.keys.has(code);
  }

  consumeMouse() {
    const m = { ...this.mouse };
    this.mouse.x = this.mouse.y = 0;
    return m;
  }

  consumeClick() {
    const c = this.clicked;
    this.clicked = false;
    return c;
  }
}
