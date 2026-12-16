import { ChatGateway } from './chat.gateway';

describe('ChatGateway - C46 Security', () => {
  let gateway: ChatGateway;
  let jwtService: any;
  let prisma: any;
  let client: any;

  beforeEach(() => {
    jwtService = {
      verifyAsync: jest.fn().mockResolvedValue({
        sub: 'buyer-a',
        sessionVersion: 1,
      }),
    };

    prisma = {
      user: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'buyer-a',
          sessionVersion: 1,
        }),
      },
      chatRoom: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'room-1',
        }),
      },
    };

    client = {
      handshake: {
        auth: { token: 'test-token' },
      },
      join: jest.fn().mockResolvedValue(undefined),
      leave: jest.fn().mockResolvedValue(undefined),
      disconnect: jest.fn(),
      emit: jest.fn(),
    };

    gateway = new ChatGateway(jwtService, prisma);
  });

  it('accepts an authenticated participant', async () => {
    const result = await gateway.handleJoinRoom(
      { roomId: 'room-1' },
      client,
    );

    expect(result.ok).toBe(true);
    expect(client.join).toHaveBeenCalledWith(
      'chat:room-1',
    );
  });

  it('rejects an anonymous connection', async () => {
    client.handshake.auth = {};

    const result = await gateway.handleJoinRoom(
      { roomId: 'room-1' },
      client,
    );

    expect(result.ok).toBe(false);
    expect(client.join).not.toHaveBeenCalled();
    expect(client.disconnect).toHaveBeenCalledWith(true);
  });

  it('rejects an invalid JWT', async () => {
    jwtService.verifyAsync.mockRejectedValue(
      new Error('Invalid token'),
    );

    const result = await gateway.handleJoinRoom(
      { roomId: 'room-1' },
      client,
    );

    expect(result.ok).toBe(false);
    expect(client.join).not.toHaveBeenCalled();
  });

  it('rejects a revoked session', async () => {
    prisma.user.findUnique.mockResolvedValue({
      id: 'buyer-a',
      sessionVersion: 2,
    });

    const result = await gateway.handleJoinRoom(
      { roomId: 'room-1' },
      client,
    );

    expect(result.ok).toBe(false);
    expect(client.join).not.toHaveBeenCalled();
  });

  it('rejects a non-participant', async () => {
    prisma.chatRoom.findFirst.mockResolvedValue(null);

    const result = await gateway.handleJoinRoom(
      { roomId: 'room-1' },
      client,
    );

    expect(result).toEqual({
      ok: false,
      code: 'FORBIDDEN',
    });

    expect(client.join).not.toHaveBeenCalled();
  });

  it('checks room membership in the database', async () => {
    await gateway.handleJoinRoom(
      { roomId: 'room-1' },
      client,
    );

    expect(prisma.chatRoom.findFirst)
      .toHaveBeenCalledWith({
        where: {
          id: 'room-1',
          OR: [
            { buyerId: 'buyer-a' },
            { professionalId: 'buyer-a' },
          ],
        },
        select: { id: true },
      });
  });

  it('rejects an empty room identifier', async () => {
    const result = await gateway.handleJoinRoom(
      { roomId: '' },
      client,
    );

    expect(result).toEqual({
      ok: false,
      code: 'INVALID_ROOM',
    });

    expect(client.join).not.toHaveBeenCalled();
  });

  it('delivers messages to authorized participants', async () => {
    gateway.server = {
      in: jest.fn().mockReturnValue({
        fetchSockets: jest.fn().mockResolvedValue([
          client,
        ]),
      }),
    } as any;

    const message = {
      id: 'message-1',
      content: 'C46 test message',
    };

    await gateway.emitNewMessage('room-1', message);

    expect(client.emit).toHaveBeenCalledWith(
      'newMessage',
      message,
    );
  });

  it('prevents delivery to a revoked session', async () => {
    prisma.user.findUnique.mockResolvedValue({
      id: 'buyer-a',
      sessionVersion: 2,
    });

    gateway.server = {
      in: jest.fn().mockReturnValue({
        fetchSockets: jest.fn().mockResolvedValue([
          client,
        ]),
      }),
    } as any;

    await gateway.emitNewMessage('room-1', {
      content: 'Confidential test message',
    });

    expect(client.emit).not.toHaveBeenCalled();
    expect(client.disconnect).toHaveBeenCalledWith(true);
  });

  it('prevents delivery to a non-participant', async () => {
    prisma.chatRoom.findFirst.mockResolvedValue(null);

    gateway.server = {
      in: jest.fn().mockReturnValue({
        fetchSockets: jest.fn().mockResolvedValue([
          client,
        ]),
      }),
    } as any;

    await gateway.emitNewMessage('room-1', {
      content: 'Confidential test message',
    });

    expect(client.emit).not.toHaveBeenCalled();
    expect(client.leave).toHaveBeenCalledWith(
      'chat:room-1',
    );
  });
});