import axios from "axios";

interface Config {
  serviceName: string;
  apiKey: string;
}

interface ConfigInternal extends Config {
  endpoint: string;
}

/**
 * Default configuration for the Spectrum SDK.
 * Defines the default endpoint for sending logs and metrics.
 */
const DEFAULT_ENDPOINT = process.env.SPECTRUM_ENDPOINT || 'http://localhost:3001/ingest';

let config: ConfigInternal;

/**
 * Initializes the Spectrum SDK with the provided configurations.
 * 
 * @param options - Object containing the service configurations, including the service name and API key.
 * 
 * @example
 * init({ serviceName: 'MyService', apiKey: 'my-api-key' });
 */
export const init = (options: Config) => {
  config = {
    ...options,
    endpoint: DEFAULT_ENDPOINT
  };
  console.log(
    `[Spectrum SDK] Inicializado para o serviço: ${config.serviceName}`,
  );

  // Ativa a captura automática de erros não tratados
  setupGlobalErrorHandlers();
};

/**
 * Sends logs to the Spectrum platform.
 * 
 * @param level - Log level (info, warn, error).
 * @param message - Descriptive log message.
 * @param metadata - Additional data related to the log (optional).
 * 
 * @example
 * send('info', 'Example message', { key: 'value' });
 */
const send = async (level: string, message: string, metadata?: any) => {
  if (!config) {
    console.warn("[Spectrum SDK] SDK não inicializado. Chame init() primeiro!");
    return;
  }
  try {
    await axios.post(
      config.endpoint,
      {
        level,
        message,
        serviceName: config.serviceName,
        metadata,
      },
      {
        headers: {
          "x-api-key": config.apiKey,
        },
      },
    );
  } catch (err) {
    console.error(
      "[Spectrum SDK] Falha ao enviar log para a plataforma Spectrum:",
      err,
    );
  }
};

/**
 * Logger object that provides methods to log messages with different severity levels.
 * 
 * @example
 * logger.info('Informative message');
 * logger.warn('Warning message');
 * logger.error('Error message');
 */
export const logger = {
  info: (msg: string, meta?: any) => send("info", msg, meta),
  warn: (msg: string, meta?: any) => send("warn", msg, meta),
  error: (msg: string, meta?: any) => send("error", msg, meta),
};

/**
 * Sets up global handlers to capture unhandled errors.
 * 
 * - Captures unhandled exceptions (uncaughtException).
 * - Captures unhandled Promise rejections (unhandledRejection).
 */
function setupGlobalErrorHandlers() {
  process.on("uncaughtException", (error) => {
    logger.error(`Uncaught Exception: ${error.message}`, {
      stack: error.stack,
    });
    setTimeout(() => process.exit(1), 1000); // Dá tempo de enviar o log antes de fechar
  });

  process.on("unhandledRejection", (reason: any) => {
    logger.error(`Unhandled Rejection: ${reason?.message || reason}`, {
      reason,
    });
  });
}

/**
 * Performance middleware to measure the response time of HTTP requests.
 * 
 * - Measures response time in milliseconds.
 * - Sends performance metrics to the Spectrum platform.
 * 
 * @returns A middleware function compatible with frameworks like Express.
 * 
 * @example
 * app.use(middleware());
 */
export const middleware = () => {
  return (req: any, res: any, next: any) => {
    const start = process.hrtime(); 

    res.on("finish", () => {
      const diff = process.hrtime(start);
      const durationInMs = (diff[0] * 1e3 + diff[1] * 1e-6).toFixed(2); 

      send("info", `Métrica de Performance: ${req.method} ${req.url}`, {
        type: "http-metric",
        method: req.method,
        route: req.route?.path || req.url,
        statusCode: res.statusCode,
        durationMs: parseFloat(durationInMs),
        ip: req.ip,
      });
    });
    next();
  };
};

