export class MissingKey extends Error {
  key: string;

  constructor(key: string) {
    super(`Variabile mancante: ${key}`);
    this.key = key;
  }
}
