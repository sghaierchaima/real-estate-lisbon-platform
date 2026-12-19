import {
    INestApplication,
    ValidationPipe,
} from '@nestjs/common';

import { Test } from '@nestjs/testing';
import { ConfigModule } from '@nestjs/config';
import request = require('supertest');

import { randomUUID } from 'crypto';
import {
    mkdirSync,
    mkdtempSync,
    readdirSync,
    rmSync,
} from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { deflateSync } from 'zlib';

import { PrismaModule } from '../src/database/prisma.module';
import { PrismaService } from '../src/database/prisma.service';
import { AuthModule } from '../src/modules/auth/auth.module';
import { ContactModule } from '../src/modules/contact/contact.module';
import { StoriesModule } from '../src/modules/stories/stories.module';
import { validateEnv } from '../src/config/env.validation';

function crc32(buffer: Buffer): number {
    let crc = 0xffffffff;

    for (const byte of buffer) {
        crc ^= byte;

        for (let i = 0; i < 8; i++) {
            crc = (crc >>> 1) ^
                (0xedb88320 & -(crc & 1));
        }
    }

    return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
    const name = Buffer.from(type);
    const length = Buffer.alloc(4);
    const checksum = Buffer.alloc(4);

    length.writeUInt32BE(data.length);
    checksum.writeUInt32BE(
        crc32(Buffer.concat([name, data])),
    );

    return Buffer.concat([
        length,
        name,
        data,
        checksum,
    ]);
}

function createOversizedPng(): Buffer {
    const width = 900;
    const height = 900;

    const header = Buffer.alloc(13);
    header.writeUInt32BE(width, 0);
    header.writeUInt32BE(height, 4);
    header[8] = 8;
    header[9] = 2;

    const pixels = Buffer.alloc(
        (width * 3 + 1) * height,
    );

    return Buffer.concat([
        Buffer.from([
            137, 80, 78, 71, 13, 10, 26, 10,
        ]),
        pngChunk('IHDR', header),
        pngChunk(
            'IDAT',
            deflateSync(pixels, { level: 0 }),
        ),
        pngChunk('IEND', Buffer.alloc(0)),
    ]);
}

describe('N10 - Validation serveur', () => {
    let app: INestApplication;
    let prisma: PrismaService;
    let token: string;
    let userId: string;
    let testRoot: string;

    const initialDirectory = process.cwd();
    const marker = `N10-${randomUUID()}`;
    const email = `${marker}@example.com`;

    jest.setTimeout(60000);

    beforeAll(async () => {
        const databaseUrl = process.env.DATABASE_URL;

        if (!databaseUrl) {
            throw new Error('DATABASE_URL missing');
        }

        const db = new URL(databaseUrl);

        if (
            process.env.NODE_ENV !== 'test' ||
            db.hostname !== '127.0.0.1' ||
            db.port !== '55440' ||
            db.pathname !== '/realestate_c40_test' ||
            db.username !== 'c40_test'
        ) {
            throw new Error(
                'STOP: isolated test database required',
            );
        }

        const moduleFixture =
            await Test.createTestingModule({
                imports: [
                    ConfigModule.forRoot({
                        isGlobal: true,
                        ignoreEnvFile: true,
                        validate: validateEnv,
                    }),

                    PrismaModule,
                    AuthModule,
                    ContactModule,
                    StoriesModule,
                ],
            }).compile();

        app = moduleFixture.createNestApplication();

        app.useGlobalPipes(
            new ValidationPipe({
                whitelist: true,
                forbidNonWhitelisted: true,
                transform: true,
                transformOptions: {
                    enableImplicitConversion: true,
                },
            }),
        );

        await app.init();

        prisma = app.get(PrismaService);

        const registration =
            await request(app.getHttpServer())
                .post('/auth/register')
                .send({
                    email,
                    password: 'N10TestPassword2026!',
                    fullName: 'N10 Test Buyer',
                })
                .expect(201);

        token = registration.body.accessToken;
        userId = registration.body.user.id;

        testRoot = mkdtempSync(
            join(tmpdir(), 'n10-uploads-'),
        );

        mkdirSync(
            join(testRoot, 'uploads', 'stories'),
            { recursive: true },
        );

        process.chdir(testRoot);
    });

    it(
        'N10-CONTACT-01 - Invalid email rejected and not persisted',
        async () => {
            const response =
                await request(app.getHttpServer())
                    .post('/contact')
                    .send({
                        name: marker,
                        email: 'invalid-email',
                        subject: 'General enquiry',
                        message: 'N10 server validation test.',
                    });

            const count =
                await prisma.contactMessage.count({
                    where: { name: marker },
                });

            console.log('Contact HTTP:', response.status);
            console.log('Persisted messages:', count);

            expect(response.status).toBe(400);

            expect(
                JSON.stringify(response.body),
            ).toMatch(/email/i);

            expect(count).toBe(0);
        },
    );

    async function verifyRejectedImage(
        suffix: string,
        buffer: Buffer,
        filename: string,
        contentType: string,
        expectedMessage: string,
        expectedStatus: number = 400,
    ) {
        const title = `${marker}-${suffix}`;

        const directory = join(
            testRoot,
            'uploads',
            'stories',
        );

        const before = new Set(
            readdirSync(directory),
        );

        const response =
            await request(app.getHttpServer())
                .post('/stories')
                .set(
                    'Authorization',
                    `Bearer ${token}`,
                )
                .field('title', title)
                .field('excerpt', 'N10 validation test')
                .field('content', 'N10 test content')
                .field('author', 'Test Buyer')
                .field('location', 'Lisbon')
                .attach('images', buffer, {
                    filename,
                    contentType,
                });

        const count = await prisma.story.count({
            where: { title },
        });

        const residualFiles =
            readdirSync(directory).filter(
                (file) => !before.has(file),
            );

        console.log('Image HTTP:', response.status);
        console.log('Image error:', response.body.message);
        console.log('Persisted stories:', count);
        console.log(
            'Residual files:',
            residualFiles.length,
        );

        expect(response.status).toBe(expectedStatus);

        expect(
            JSON.stringify(response.body),
        ).toContain(expectedMessage);

        expect(count).toBe(0);
        expect(residualFiles).toHaveLength(0);
    }

    it(
        'N10-IMAGE-01 - Oversized PNG rejected',
        async () => {
            const image = createOversizedPng();

            expect(image.length).toBeGreaterThan(
                2 * 1024 * 1024,
            );

            await verifyRejectedImage(
                'oversized',
                createOversizedPng(),
                'large.png',
                'image/png',
                'File too large',
                413,
            );
        },
    );

    it(
        'N10-IMAGE-02 - Invalid MIME type rejected',
        async () => {
            await verifyRejectedImage(
                'invalid-type',
                Buffer.from('This is a text file'),
                'invalid.png',
                'text/plain',
                'Invalid file type',
            );
        },
    );

    it(
    'N10-IMAGE-03 - Valid PNG accepted and persisted',
    async () => {
        const title = `${marker}-valid-image`;

        const image = Buffer.from(
            'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgaPgPAAIDAYAkYfWXAAAAAElFTkSuQmCC',
            'base64',
        );

        const directory = join(
            testRoot,
            'uploads',
            'stories',
        );

        const before = new Set(
            readdirSync(directory),
        );

        const response =
            await request(app.getHttpServer())
                .post('/stories')
                .set(
                    'Authorization',
                    `Bearer ${token}`,
                )
                .field('title', title)
                .field('excerpt', 'N10 validation test')
                .field('content', 'N10 test content')
                .field('author', 'Test Buyer')
                .field('location', 'Lisbon')
                .attach('images', image, {
                    filename: 'valid.png',
                    contentType: 'image/png',
                });

        const count = await prisma.story.count({
            where: { title },
        });

        const createdFiles =
            readdirSync(directory).filter(
                (file) => !before.has(file),
            );

        console.log('Valid image HTTP:', response.status);
        console.log('Persisted stories:', count);
        console.log('Created files:', createdFiles.length);

        expect(response.status).toBe(201);
        expect(count).toBe(1);
        expect(createdFiles).toHaveLength(1);
        expect(createdFiles[0]).toMatch(/\.png$/i);
    },
);

    afterAll(async () => {
        process.chdir(initialDirectory);

        try {
            if (prisma) {
                await prisma.story.deleteMany({
                    where: {
                        title: { startsWith: marker },
                    },
                });

                await prisma.contactMessage.deleteMany({
                    where: {
                        name: marker,
                    },
                });

                if (userId) {
                    try {
                        await prisma.user.deleteMany({
                            where: { id: userId, email },
                        });
                    } catch {
                        console.warn(
                            'Isolated test account retained.',
                        );
                    }
                }
            }
        } finally {
            if (app) {
                await app.close();
            }

            if (testRoot) {
                rmSync(testRoot, {
                    recursive: true,
                    force: true,
                });
            }
        }
    });
});