import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { Role } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import {
  ExtractJwt,
  Strategy,
} from 'passport-jwt';

type JwtPayload = {
  sub: string;
  email: string;
  role: Role;
  sessionVersion?: number;
};

@Injectable()
export class JwtStrategy extends PassportStrategy(
  Strategy,
  'jwt',
) {
  constructor(
    private readonly prisma: PrismaService,
    configService: ConfigService,
  ) {
    const secret =
      configService.get<string>(
        'JWT_SECRET',
      );

    if (!secret) {
      throw new Error(
        'JWT_SECRET is not configured.',
      );
    }

    super({
      jwtFromRequest:
        ExtractJwt.fromAuthHeaderAsBearerToken(),

      ignoreExpiration: false,

      secretOrKey: secret,
    });
  }

 async validate(payload: JwtPayload) {
  const user = await this.prisma.user.findUnique({
    where: { id: payload.sub },
    select: {
      id: true,
      email: true,
      role: true,
      sessionVersion: true,
    },
  });

  if (!user || payload.sessionVersion !== user.sessionVersion) {
    throw new UnauthorizedException('Session expired. Please sign in again.');
  }

  return {
    id: user.id,
    email: user.email,
    role: user.role,
  };
}
}