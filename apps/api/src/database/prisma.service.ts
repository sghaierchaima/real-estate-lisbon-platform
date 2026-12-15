
import {
  Injectable,
  OnModuleInit,
} from '@nestjs/common';

import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';

@Injectable()
export class PrismaService
  extends PrismaClient
  implements OnModuleInit
{
  constructor() {
    const databaseUrl = process.env.DATABASE_URL;

    if (!databaseUrl) {
      throw new Error(
        'DATABASE_URL is not defined in .env',
      );
    }

    const adapter = new PrismaPg({
      connectionString: databaseUrl,
    });

    super({
      adapter,
      omit: {
        professionalProfile: {
          verificationDocumentUrl: true,
          verificationDocumentName: true,
          verificationDocumentMimeType: true,
          verificationDocumentPublicId: true,
          verificationDocumentResourceType: true,
          verificationDocumentFormat: true,
        },
      },
    });
  }

  async onModuleInit() {
    await this.$connect();
  }
}
