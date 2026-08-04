import { ArgumentsHost, Catch, type ExceptionFilter } from "@nestjs/common";
import type { FastifyReply } from "fastify";
import { DomainError } from "./errors";

/**
 * Turns any of our errors into a response, always in the same shape.
 *
 * The status and the code come from the error itself, so there is no table
 * here to keep in sync. It also means the controllers can throw the same
 * errors a background worker would, with no try/catch anywhere in them.
 */
@Catch(DomainError)
export class DomainExceptionFilter implements ExceptionFilter {
  catch(exception: DomainError, host: ArgumentsHost): void {
    void host
      .switchToHttp()
      .getResponse<FastifyReply>()
      .status(exception.status)
      .send({ error: { code: exception.code, message: exception.message } });
  }
}
