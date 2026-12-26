import { readFile } from "node:fs/promises";

export class MockAdapter {
  constructor(mockPath) {
    this.id = "mock";
    this.mockPath = mockPath;
  }

  async complete() {
    return readFile(this.mockPath, "utf8");
  }
}
