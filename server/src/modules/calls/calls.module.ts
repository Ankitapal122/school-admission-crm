import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { CallRecordingsController } from './calls.controller';
import { CallsService } from './calls.service';
import { PrismaModule } from '../../prisma/prisma.module';

@Module({
  imports: [
    PrismaModule,
    JwtModule.register({
      secret: process.env.JWT_SECRET || 'uttarakhand-crm-enterprise-jwt-secret-2026',
    }),
  ],
  controllers: [CallRecordingsController],
  providers: [CallsService],
  exports: [CallsService],
})
export class CallsModule {}
