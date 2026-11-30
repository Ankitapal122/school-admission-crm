import { Module, forwardRef } from '@nestjs/common';
import { LeadsService } from './leads.service';
import { LeadsController, MatchController, ScoringController } from './leads.controller';
import { CommunicationsModule } from '../communications/communications.module';

@Module({
  imports: [forwardRef(() => CommunicationsModule)],
  providers: [LeadsService],
  controllers: [LeadsController, ScoringController, MatchController],
  exports: [LeadsService],
})
export class LeadsModule {}
