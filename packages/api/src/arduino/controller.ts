import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Header,
  Headers,
  Param,
  Post,
  Query,
  Sse,
  StreamableFile,
  UnauthorizedException,
} from '@nestjs/common';
import { Observable } from 'rxjs';
import { z } from 'zod';
import { SupabaseAuthService } from '../auth/supabase-auth.service.js';
import { active, boardSchema } from './runtime.js';
import { ArduinoService, scopeSchema, startSchema, view } from './service.js';

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const value = schema.safeParse(input);
  if (!value.success) throw new BadRequestException();
  return value.data;
}
@Controller('arduino/builds')
export class ArduinoController {
  constructor(
    private readonly builds: ArduinoService,
    private readonly auth: SupabaseAuthService,
  ) {}
  private async identify(header?: string) {
    if (!header?.startsWith('Bearer ')) throw new UnauthorizedException();
    return (await this.auth.verifyAccessToken(header.slice(7))).authUserId;
  }
  @Post()
  async start(@Headers('authorization') header: string, @Body() input: unknown) {
    return this.builds.start(await this.identify(header), parse(startSchema, input));
  }
  @Get()
  async list(@Headers('authorization') header: string, @Query() input: Record<string, string>) {
    return this.builds.list(
      await this.identify(header),
      parse(scopeSchema, input),
      parse(z.uuid().optional(), input.cursor),
    );
  }
  @Get(':id')
  async detail(@Headers('authorization') header: string, @Param('id') id: string) {
    return view((await this.builds.owned(await this.identify(header), parse(z.uuid(), id))).row, true);
  }
  @Post(':id/cancel')
  async cancel(@Headers('authorization') header: string, @Param('id') id: string) {
    return this.builds.cancel(await this.identify(header), parse(z.uuid(), id));
  }
  @Get(':id/firmware/:board')
  @Header('Cache-Control', 'private, no-store')
  async firmware(
    @Headers('authorization') header: string,
    @Param('id') id: string,
    @Param('board') board: string,
  ) {
    return new StreamableFile(
      await this.builds.firmware(await this.identify(header), parse(z.uuid(), id), parse(boardSchema, board)),
    );
  }
  @Sse(':id/events')
  async events(@Headers('authorization') header: string, @Param('id') value: string) {
    const authId = await this.identify(header),
      id = parse(z.uuid(), value);
    return new Observable<{ data: string }>((subscriber) => {
      let reading = false,
        dirty = false;
      const emit = async () => {
        if (reading) {
          dirty = true;
          return;
        }
        reading = true;
        try {
          do {
            dirty = false;
            const { row } = await this.builds.owned(authId, id);
            subscriber.next({ data: JSON.stringify(view(row)) });
            if (!active.includes(row.status)) subscriber.complete();
          } while (dirty && !subscriber.closed);
        } catch {
          subscriber.complete();
        } finally {
          reading = false;
        }
      };
      const off = this.builds.subscribe(id, () => void emit());
      const timeout = setTimeout(() => subscriber.complete(), 135000);
      void emit();
      return () => {
        off();
        clearTimeout(timeout);
      };
    });
  }
}
