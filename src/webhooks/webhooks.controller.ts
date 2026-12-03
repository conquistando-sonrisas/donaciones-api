import { BadRequestException, Body, Controller, Headers, HttpCode, Logger, Param, Post, Query, Res, UseGuards } from '@nestjs/common';
import { MercadoPagoWebhookGuard } from './mercado-pago-webhook.guard';
import { DonacionesService } from 'src/donaciones/donaciones.service';
import { MercadoPagoWebhookDto, CreatePaymentWebhookSignaturesDto } from './dtos/create-payment-webook.dto';
import { Donador } from 'src/donaciones/entities/donador.entity';
import { Donacion } from 'src/donaciones/entities/donacion.entity';

@Controller({
  path: 'webhooks',
  version: '1'
})
export class WebhooksController {
  private readonly logger = new Logger(WebhooksController.name, { timestamp: true })

  constructor(
    private readonly donacionesService: DonacionesService
  ) { }



  @UseGuards(MercadoPagoWebhookGuard)
  @Post('/mercado-pago/:type')
  @HttpCode(200)
  async handleMercadoPagoPaymentUpdate(
    @Body() body: MercadoPagoWebhookDto,
    @Param('type') donacionType: 'one-time' | 'monthly'
  ) {

    if (body.type === 'payment') {
      const paymentId = body.data.id;
      const existing = await this.donacionesService.getDonacionByPaymentId(paymentId);
      const details = await this.donacionesService.getPaymentDetails(paymentId);
      this.logger.log(`Pago ${paymentId}: ${details.status}::${details.status_detail}`);

      if (existing) {
        const becameApproved = await this.donacionesService.updateDonacionStatus(existing, details);
        if (becameApproved) {
          this.sendThankYouEmail(existing.donador, existing);
        }
        return;
      }

      const { donacion, donador } = await this.donacionesService.saveDonacion(donacionType, details);
      if (this.donacionesService.isApproved(donacion)) {
        this.sendThankYouEmail(donador, donacion);
      }

      return;
    }


    if (body.type === 'subscription_preapproval') {
      const mercadoPagoPreapprovalId = body.data.id;
      const existingRecurringDonacion = await this.donacionesService.getRecurringDonacionByMercadoPagoId(mercadoPagoPreapprovalId);

      if (existingRecurringDonacion.length > 0) return;

      const details = await this.donacionesService.getSuscriptionDetails(mercadoPagoPreapprovalId);
      this.logger.log(`Suscripción ${mercadoPagoPreapprovalId}: ${details.status}`);

      const { recurring, donador } = await this.donacionesService.saveRecurringDonacion(details);
      setImmediate(async () => {
        try {

          await this.donacionesService.sendThankYouEmailForRecurringDonacion(donador, recurring);
        } catch (e) {
          this.logger.error(e);
        }
      })
      return;
    }

    this.logger.log(JSON.stringify({
      message: 'Unhandled webhook type', body
    }, null, 2));

    return;
  }



  private sendThankYouEmail(donador: Donador, donacion: Donacion) {
    setImmediate(async () => {
      try {
        await this.donacionesService.sendThankYouEmailForDonacion(donador, donacion);
      } catch (e) {
        this.logger.error(e);
      }
    })
  }

}
