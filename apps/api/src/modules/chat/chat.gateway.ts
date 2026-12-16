import {
  ConnectedSocket,
  MessageBody,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
  OnGatewayInit,
} from '@nestjs/websockets';

import { Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Server, Socket } from 'socket.io';
import { PrismaService } from '../../database/prisma.service';

@WebSocketGateway({
  cors: {
    origin: [
      'http://localhost:3000',
      'https://real-estate-lisbon-platform-amber.vercel.app',
    ],
    credentials: true,
  },
})
export class ChatGateway implements OnGatewayInit {
  @WebSocketServer()
  server!: Server;

  private readonly logger = new Logger(ChatGateway.name);

  constructor(
    private readonly jwtService: JwtService,
    private readonly prisma: PrismaService,
  ) {}

  private async authenticate(client: {
    handshake: Socket['handshake'];
  }): Promise<string> {
    const token = client.handshake.auth?.token;

    if (typeof token !== 'string' || !token) {
      throw new Error('Unauthorized');
    }

    const payload = await this.jwtService.verifyAsync<{
      sub: string;
      sessionVersion?: number;
    }>(token);

    if (!payload.sub) {
      throw new Error('Unauthorized');
    }

    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      select: {
        id: true,
        sessionVersion: true,
      },
    });

    if (
      !user ||
      payload.sessionVersion !== user.sessionVersion
    ) {
      throw new Error('Unauthorized');
    }

    return user.id;
  }

  afterInit(server: Server) {
    server.use(async (client, next) => {
      try {
        await this.authenticate(client);
        next();
      } catch {
        next(new Error('Unauthorized'));
      }
    });
  }

  private async isParticipant(
    roomId: string,
    userId: string,
  ): Promise<boolean> {
    const room = await this.prisma.chatRoom.findFirst({
      where: {
        id: roomId,
        OR: [
          { buyerId: userId },
          { professionalId: userId },
        ],
      },
      select: { id: true },
    });

    return Boolean(room);
  }

  @SubscribeMessage('joinRoom')
  async handleJoinRoom(
    @MessageBody() data: { roomId: string },
    @ConnectedSocket() client: Socket,
  ) {
    let userId: string;

    try {
      userId = await this.authenticate(client);
    } catch {
      client.disconnect(true);

      return {
        ok: false,
        code: 'UNAUTHORIZED',
      };
    }

    if (
      typeof data?.roomId !== 'string' ||
      !data.roomId.trim() ||
      data.roomId.length > 128
    ) {
      return {
        ok: false,
        code: 'INVALID_ROOM',
      };
    }

    const allowed = await this.isParticipant(
      data.roomId,
      userId,
    );

    if (!allowed) {
      return {
        ok: false,
        code: 'FORBIDDEN',
      };
    }

    await client.join(`chat:${data.roomId}`);

    return {
      ok: true,
      message: `Joined room ${data.roomId}`,
    };
  }

  async emitNewMessage(
    roomId: string,
    message: any,
  ) {
    const channel = `chat:${roomId}`;

    try {
      const clients = await this.server
        .in(channel)
        .fetchSockets();

      for (const client of clients) {
        try {
          const userId = await this.authenticate(client);

          const allowed = await this.isParticipant(
            roomId,
            userId,
          );

          if (!allowed) {
            await client.leave(channel);
            continue;
          }

          client.emit('newMessage', message);
        } catch {
          client.disconnect(true);
        }
      }
    } catch {
      this.logger.warn(
        'Secure message delivery failed',
      );
    }
  }
}