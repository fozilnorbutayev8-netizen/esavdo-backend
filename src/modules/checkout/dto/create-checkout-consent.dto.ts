import { Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayMinSize, ArrayUnique, Equals, IsArray, IsString, IsUUID,
  Matches, ValidateNested,
} from 'class-validator';

export class AcceptedShipmentDto {
  @IsUUID()
  quoteShipmentId: string;

  @IsString()
  @Matches(/^(0|[1-9]\d{0,19})$/)
  deliveryFee: string;
}

export class CreateCheckoutConsentDto {
  @IsUUID()
  quoteId: string;

  @IsString()
  @Matches(/^[a-f0-9]{64}$/)
  quoteHash: string;

  @Equals(true)
  accept: true;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  selectedCartItemIds: string[];

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(1000)
  @ValidateNested({ each: true })
  @Type(() => AcceptedShipmentDto)
  acceptedShipmentPlan: AcceptedShipmentDto[];
}
