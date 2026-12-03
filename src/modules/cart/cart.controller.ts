import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { AuthenticatedRequest } from '../auth/jwt-auth.guard.js';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { Roles } from '../roles/roles.decorator.js';
import { RolesGuard } from '../roles/roles.guard.js';
import { AddCartItemDto } from './dto/add-cart-item.dto.js';
import { UpdateCartItemDto } from './dto/update-cart-item.dto.js';
import { CartService } from './cart.service.js';

@Controller('cart')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('buyer')
export class CartController {
  constructor(private readonly cartService: CartService) {}

  @Get()
  getCart(@Req() request: AuthenticatedRequest) {
    return this.cartService.getCart(request.user.sub);
  }

  @Post('items')
  addItem(
    @Req() request: AuthenticatedRequest,
    @Body() body: AddCartItemDto,
  ) {
    return this.cartService.addItem(request.user.sub, body.variantId, body.quantity);
  }

  @Patch('items/:variantId')
  updateItem(
    @Req() request: AuthenticatedRequest,
    @Param('variantId', ParseUUIDPipe) variantId: string,
    @Body() body: UpdateCartItemDto,
  ) {
    return this.cartService.updateItem(request.user.sub, variantId, body.quantity);
  }

  @Delete('items/:variantId')
  @HttpCode(204)
  async removeItem(
    @Req() request: AuthenticatedRequest,
    @Param('variantId', ParseUUIDPipe) variantId: string,
  ): Promise<void> {
    await this.cartService.removeItem(request.user.sub, variantId);
  }

  @Delete()
  @HttpCode(204)
  async clearCart(@Req() request: AuthenticatedRequest): Promise<void> {
    await this.cartService.clearCart(request.user.sub);
  }
}
