import { Body, Controller, Delete, Get, Headers, HttpCode, Inject, Param, Post, Put, Req } from '@nestjs/common';
import { Public, PublicWrite, Roles, type Caller, type GatewayRequest } from '../../gateway.js';
import { currentTransaction } from '../../idempotency.js';
import { StaffService } from './staff.service.js';

type Signed = GatewayRequest & { caller: Caller };
type Fields = Record<string, unknown> | null;

// Shop staff and shop devices. Every route under a store is for that store's owner; the
// service checks the store, the role guard keeps out everyone who owns no shop at all.
@Controller('v1')
export class StaffController {
  constructor(@Inject(StaffService) private readonly staff: StaffService) {}

  @Post('stores/:storeId/devices')
  @Roles('merchant_owner')
  @HttpCode(201)
  registerShopDevice(@Req() request: Signed, @Param('storeId') storeId: string, @Body() body: Fields) {
    return this.staff.registerDevice(currentTransaction(), request.caller, storeId, body?.platform);
  }

  @Delete('stores/:storeId/devices/:deviceId')
  @Roles('merchant_owner')
  revokeShopDevice(
    @Req() request: Signed,
    @Param('storeId') storeId: string,
    @Param('deviceId') deviceId: string,
  ) {
    return this.staff.revokeDevice(currentTransaction(), request.caller, storeId, deviceId);
  }

  @Get('stores/:storeId/staff')
  @Roles('merchant_owner')
  listStoreStaff(@Req() request: Signed, @Param('storeId') storeId: string) {
    return this.staff.listStaff(request.caller, storeId);
  }

  @Post('stores/:storeId/staff')
  @Roles('merchant_owner')
  @HttpCode(201)
  addStoreStaff(@Req() request: Signed, @Param('storeId') storeId: string, @Body() body: Fields) {
    return this.staff.addStaff(currentTransaction(), request.caller, storeId, body ?? {});
  }

  @Put('stores/:storeId/staff/:userId/pin')
  @Roles('merchant_owner')
  setStaffPin(
    @Req() request: Signed,
    @Param('storeId') storeId: string,
    @Param('userId') userId: string,
    @Body() body: Fields,
  ) {
    return this.staff.setStaffPin(currentTransaction(), request.caller, storeId, userId, body?.pin);
  }

  @Delete('stores/:storeId/staff/:userId')
  @Roles('merchant_owner')
  removeStoreStaff(@Req() request: Signed, @Param('storeId') storeId: string, @Param('userId') userId: string) {
    return this.staff.removeStaff(currentTransaction(), request.caller, storeId, userId);
  }

  @Get('devices/:deviceId/staff')
  @Public()
  listDeviceStaff(@Param('deviceId') deviceId: string, @Headers('x-device-secret') secret: string | undefined) {
    return this.staff.deviceStaff(deviceId, secret);
  }

  @Post('auth/staff-sessions')
  @PublicWrite()
  @HttpCode(201)
  staffSignIn(@Body() body: Fields) {
    return this.staff.staffSignIn(currentTransaction(), body ?? {});
  }
}
