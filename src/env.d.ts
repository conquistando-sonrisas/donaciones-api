declare namespace NodeJS {
  interface ProcessEnv {
    // Servidor
    PORT?: string;
    /** Ruta del archivo de logs, por defecto logs/app.log */
    LOG_FILE?: string;

    // Base de datos
    DB_HOST: string;
    DB_PORT: string;
    DB_USERNAME: string;
    DB_PASSWORD: string;
    DB_NAME: string;

    // Correo
    EMAIL_HOST: string;
    EMAIL_PORT: string;
    EMAIL_USER: string;
    EMAIL_PASS: string;
    /** Destinatarios del reporte, separados por comas */
    EMAILS_TO_SEND_REPORT: string;

    // Contenido de los correos
    CONTACT_PHONE: string;
    IMAGE_URL: string;

    // Seguridad
    /** Llave de 32 bytes en base64 (AES-256-GCM) */
    ENCRYPTION_SECRET: string;
    JWT_SECRET: string;

    // Mercado Pago
    DONACIONES_UNICAS_ACCESS_TOKEN: string;
    DONACIONES_RECURRENTES_ACCESS_TOKEN: string;
    DONACIONES_RECURRENTES_PREAPPROVAL_PLAN_ID: string;
    WEBHOOK_DONACIONES_UNICAS_KEY: string;
    WEBHOOK_DONACIONES_RECURRENTES_KEY: string;
  }
}
