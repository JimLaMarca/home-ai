/**
 * A problem with what someone asked for. Its message is written for them, so the page shows it as it is. Any other
 * error gets logged, and they only see "Something went wrong".
 */
export class RequestError extends Error {
  readonly status: number;

  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}
