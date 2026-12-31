import type { EntityManager } from 'typeorm';

/** Called under the parent lock after an upheld inspection decision or refund result. */
export async function finishUpheldInspection(m: EntityManager, id: string): Promise<void> {
  await m.query(`UPDATE return_requests r SET status='resolved' WHERE r.id=$1 AND r.status='inspection_review'
    AND EXISTS(SELECT 1 FROM return_disputes d WHERE d.return_request_id=r.id AND d.stage='inspection' AND d.status='resolved' AND d.resolution_outcome='uphold')
    AND (NOT EXISTS(SELECT 1 FROM return_inspection_items i WHERE i.return_request_id=r.id AND i.sellable_quantity+i.unsellable_quantity>0)
      OR EXISTS(SELECT 1 FROM return_refund_calculations c LEFT JOIN refunds f ON f.id=c.refund_id
        WHERE c.return_request_id=r.id AND (c.refund_id IS NULL OR f.status='succeeded')))`, [id]);
}
