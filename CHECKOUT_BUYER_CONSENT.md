# Buyer consent API

Buyer JWT and buyer role are required.

- `POST /checkout/consents` records explicit acceptance of a quote.
- `GET /checkout/consents/:consentId` returns the buyer's own consent.

Example request

```json
{
  "quoteId": "00000000-0000-4000-8000-000000000001",
  "quoteHash": "<payload_hash from the quote>",
  "accept": true,
  "selectedCartItemIds": ["00000000-0000-4000-8000-000000000002"],
  "acceptedShipmentPlan": [
    {
      "quoteShipmentId": "00000000-0000-4000-8000-000000000003",
      "deliveryFee": "5000"
    }
  ]
}
```

Use the quote's `selected_cart_item_ids`, shipment IDs and delivery fees.
Changing the selection or delivery plan requires a new quote. The server
compares the submitted evidence with the immutable quote and stores the
server's prices and fees. An expired quote or changed cart returns 409.
A quote or consent belonging to another buyer returns 404.

Identical concurrent submissions return the same consent ID. Consent creates
no order or stock hold. Checkout revalidates the quote and inventory in its
own transaction. Quote creation still requires configured pricing, address
and delivery policies. No production migrations or integrations are activated
by the consent API.
