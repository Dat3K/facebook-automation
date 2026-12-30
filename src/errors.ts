export class ValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ValidationError";
  }
}

export class NotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NotFoundError";
  }
}

export class ConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConflictError";
  }
}

export class AppError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "AppError";
    this.status = status;
  }
}

export class PostFailureError extends Error {
  screenshotPath: string | null;

  constructor(message: string, screenshotPath: string | null = null) {
    super(message);
    this.name = "PostFailureError";
    this.screenshotPath = screenshotPath;
  }
}

export class AccountBlockedError extends Error {
  screenshotPath: string | null;

  constructor(message: string, screenshotPath: string | null = null) {
    super(message);
    this.name = "AccountBlockedError";
    this.screenshotPath = screenshotPath;
  }
}
