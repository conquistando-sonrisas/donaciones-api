import { Type } from "class-transformer";
import { IsDefined, IsNegative, IsNotEmpty, IsNumber, IsString, ValidateNested } from "class-validator";

class NestedDataDto {

  @IsString()
  @IsNotEmpty()
  id: string;
}

export class MercadoPagoWebhookDto {

  @IsDefined()
  @ValidateNested()
  @Type(() => NestedDataDto)
  data: NestedDataDto;

  @IsString()
  @IsNotEmpty()
  @IsDefined()
  type: string;

  @IsString()
  @IsNotEmpty()
  @IsDefined()
  action: string;

  // ID de la notificación, el ID del recurso viene en data.id
  @IsDefined()
  id: number | string;
}

export class CreatePaymentWebhookSignaturesDto {

  @IsDefined()
  @IsNotEmpty()
  @IsString()
  'x-signature': string;

  @IsDefined()
  @IsNotEmpty()
  @IsString()
  'x-request-id': string;
}

