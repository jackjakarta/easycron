import { eventTypeSchema } from '@/db/schema';
import { isAllowedTargetUrl, TARGET_URL_ERROR_MESSAGE } from '@/utils/url-guard';
import { z } from 'zod';

export const webhookEndpointSchema = z.object({
  url: z
    .url('Please enter a valid URL')
    .max(2000, 'URL must be at most 2000 characters')
    .refine(isAllowedTargetUrl, TARGET_URL_ERROR_MESSAGE),
  isActive: z.boolean().optional(),
  enabledEventTypes: z.array(eventTypeSchema).min(1, 'Select at least one event type'),
  projectId: z.uuid('Please enter a valid project ID'),
});

export type WebhookEndpointFormData = z.infer<typeof webhookEndpointSchema>;
