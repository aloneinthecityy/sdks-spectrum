import axios from 'axios';

interface SpectrumConfig {
  apiKey: string;
  serviceName: string;
}

interface SpectrumConfigInternal extends SpectrumConfig {
  endpoint: string;
}

/**
 * Default configuration for the Spectrum SDK for browsers.
 * Defines the default endpoint for sending logs and metrics.
 */
const DEFAULT_ENDPOINT = 'http://localhost:3001/ingest';

let config: SpectrumConfigInternal;

/**
 * Detects the device type (desktop or mobile) based on the user agent.
 * 
 * @returns A string indicating the device type: 'desktop' or 'mobile'.
 */
const getDeviceType = (): 'desktop' | 'mobile' => {
  const userAgent = navigator.userAgent.toLowerCase();
  const isMobile = /mobile|android|iphone|ipod|windows phone/.test(userAgent);
  return isMobile ? 'mobile' : 'desktop';
};

/**
 * Calculates the Time to Interactive (TTI) of the page.
 * 
 * @returns A Promise that resolves with the time in milliseconds until the page is interactive.
 */
const measureTTI = (): Promise<number> => {
  return new Promise((resolve) => {
    if ('PerformanceObserver' in window) {
      let ttiTime = performance.now();
      const observer = new PerformanceObserver((list) => {
        const lastEntry = list.getEntries().pop();
        if (lastEntry) {
          ttiTime = lastEntry.startTime + (lastEntry as any).duration;
        }
      });

      try {
        observer.observe({ entryTypes: ['longtask', 'first-input'] });
        setTimeout(() => {
          observer.disconnect();
          resolve(Math.round(ttiTime));
        }, 5000);
      } catch (e) {
        resolve(performance.now());
      }
    } else {
      resolve(performance.now());
    }
  });
};

/**
 * Captures Web Vitals metrics, such as LCP, FID, and CLS.
 * 
 * - LCP: Largest Contentful Paint.
 * - FID: First Input Delay.
 * - CLS: Cumulative Layout Shift.
 */
const captureWebVitals = () => {
  if ('web-vital' in window) return;

  if ('PerformanceObserver' in window) {
    try {
      const lcpObserver = new PerformanceObserver((list) => {
        const lastEntry = list.getEntries().pop();
        if (lastEntry) {
          SpectrumBrowser.log('info', 'Largest Contentful Paint', {
            metric: 'LCP',
            value: Math.round(lastEntry.startTime),
            url: window.location.pathname
          });
        }
      });
      lcpObserver.observe({ entryTypes: ['largest-contentful-paint'] });
    } catch (e) {
      // Ignorar se não suportado
    }
  }
};

/**
 * Monitors network performance, logging slow requests and errors.
 * 
 * - Slow requests are those that take longer than 1 second.
 * - Logs network errors with details.
 */
const monitorNetworkPerformance = () => {
  const originalFetch = window.fetch;
  window.fetch = async (...args: Parameters<typeof fetch>) => {
    const start = performance.now();
    try {
      const response = await originalFetch(...args);
      const duration = performance.now() - start;

      if (duration > 1000) {
        SpectrumBrowser.log('warn', `Slow Network Request: ${duration.toFixed(0)}ms`, {
          type: 'slow-request',
          url: String(args[0]),
          duration: Math.round(duration),
          status: response.status
        });
      }

      return response;
    } catch (error) {
      const duration = performance.now() - start;
      SpectrumBrowser.log('error', `Network Error`, {
        type: 'network-error',
        url: String(args[0]),
        error: (error as Error).message,
        duration: Math.round(duration)
      });
      throw error;
    }
  };
};

/**
 * Main object of the Spectrum SDK for browsers.
 * 
 * Provides methods to initialize the SDK, configure options, and log messages.
 */
export const SpectrumBrowser = {
  /**
   * Initializes the Spectrum SDK with the provided configurations.
   * 
   * @param options - Object containing the service configurations, such as API key and service name.
   */
  init: (options: SpectrumConfig): void => {
    config = {
      ...options,
      endpoint: DEFAULT_ENDPOINT
    };
    console.log(`[Spectrum Browser] Monitorando: ${config.serviceName}`);

    const deviceType = getDeviceType();

    window.onerror = (message, source, lineno, colno, error) => {
      SpectrumBrowser.log('error', `JS Error: ${message}`, {
        type: 'js-error',
        source,
        lineno,
        colno,
        stack: error?.stack,
        deviceType,
        url: window.location.pathname
      });
    };

    window.addEventListener('unhandledrejection', (event) => {
      SpectrumBrowser.log('error', `Unhandled Promise Rejection`, {
        type: 'unhandled-rejection',
        error: event.reason?.message || String(event.reason),
        stack: event.reason?.stack,
        deviceType,
        url: window.location.pathname
      });
    });

    window.addEventListener('load', async () => {
      const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming;
      if (nav) {
        const pageLoadTime = nav.loadEventEnd - nav.startTime;
        const tti = await measureTTI();

        SpectrumBrowser.log('info', `Page Load Complete`, {
          type: 'page-load',
          pageLoadTime: Math.round(pageLoadTime),
          tti,
          domContentLoaded: Math.round(nav.domContentLoadedEventEnd - nav.startTime),
          resourcesCount: performance.getEntriesByType('resource').length,
          deviceType,
          url: window.location.pathname
        });
      }

      captureWebVitals();
    });

    monitorNetworkPerformance();
  },

  /**
   * Sets the configurations for the Spectrum SDK.
   * 
   * @param newConfig - Object containing the configurations to be applied.
   */
  setConfig: (newConfig: Partial<SpectrumConfig>): void => {
    config = { 
      ...config, 
      ...newConfig,
      endpoint: DEFAULT_ENDPOINT
    };
    console.log(`[Spectrum Browser] Config atualizada:`, config);
  },

  /**
   * Logs messages to the Spectrum platform.
   * 
   * @param level - Log level (info, warn, error).
   * @param message - Descriptive log message.
   * @param metadata - Additional data related to the log (optional).
   */
  log: async (level: 'info' | 'warn' | 'error', message: string, metadata: any = {}) => {
    if (!config) {
      console.warn('[SpectrumBrowser] Config não inicializada');
      return;
    }
    try {
      const payload = {
        level,
        message,
        serviceName: config.serviceName,
        metadata: {
          ...metadata,
          type: metadata.type || 'browser-telemetry',
          url: metadata.url || window.location.pathname,
          timestamp: new Date().toISOString()
        }
      };

      console.log('[SpectrumBrowser] Enviando para:', config.endpoint, payload);

      const response = await axios.post(config.endpoint, payload, {
        headers: { 'x-api-key': config.apiKey }
      });
      
      console.log('[SpectrumBrowser] Sucesso:', response.status);
    } catch (err: any) {
      console.error('[SpectrumBrowser] Erro ao enviar log:', {
        error: err.message,
        status: err.response?.status,
        data: err.response?.data,
        endpoint: config.endpoint
      });
    }
  }
};
