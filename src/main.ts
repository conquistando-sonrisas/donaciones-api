import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { ValidationPipe, Version, VersioningType } from '@nestjs/common';
import helmet from 'helmet';
import { NestExpressApplication } from '@nestjs/platform-express';
import { FileLogger } from './logger/file.logger';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    logger: new FileLogger({
      logLevels: ['debug', 'error', 'fatal', 'log', 'verbose', 'warn']
    })
  });

  app.set('trust proxy', 'loopback');

  app.setGlobalPrefix('api');

  app.enableVersioning({
    type: VersioningType.URI
  });

  app.use(helmet());

  app.enableCors();

  app.useGlobalPipes(new ValidationPipe({
    enableDebugMessages: true
  }));

  await app.listen(process.env.PORT ?? 8080);
}
bootstrap();
