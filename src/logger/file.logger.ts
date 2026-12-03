import { ConsoleLogger, ConsoleLoggerOptions } from '@nestjs/common';
import { appendFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';


/** Logger que escribe a un archivo en lugar de la consola */
export class FileLogger extends ConsoleLogger {
  private readonly filepath: string;

  constructor(options: ConsoleLoggerOptions = {}) {
    super({ ...options, colors: false });
    this.filepath = path.resolve(process.env.LOG_FILE || 'logs/app.log');
    mkdirSync(path.dirname(this.filepath), { recursive: true });
  }


  protected printMessages(messages: unknown[], context = '', logLevel: Parameters<ConsoleLogger['setLogLevels']>[0][number] = 'log') {
    for (const message of messages) {
      this.write(this.formatMessage(
        logLevel,
        message,
        this.formatPid(process.pid),
        logLevel.toUpperCase().padStart(7, ' '),
        this.formatContext(context),
        this.updateAndGetTimestampDiff()
      ));
    }
  }


  protected printStackTrace(stack: string) {
    if (stack) {
      this.write(`${stack}\n`);
    }
  }


  private write(line: string) {
    try {
      appendFileSync(this.filepath, line, { mode: 0o600 });
    } catch (e) {
      // si no se puede escribir el archivo, no perder el mensaje
      process.stderr.write(`${line}${e}\n`);
    }
  }
}
