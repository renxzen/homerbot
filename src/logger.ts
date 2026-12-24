import pino from 'pino';

export function createLogger(level: string = 'info', pretty: boolean = false) {
  if (pretty) {
    return pino({
      level,
      transport: {
        target: 'pino-pretty',
        options: {
          colorize: true,
          translateTime: 'SYS:standard',
          ignore: 'pid,hostname',
        },
      },
    });
  }
  return pino({ level });
}

export type Logger = ReturnType<typeof createLogger>;
