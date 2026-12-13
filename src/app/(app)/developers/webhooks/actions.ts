'use server';

import { checkPermissions, getUser } from '@/auth/utils';
import { dbGetProjectById } from '@/db/functions/project';
import { dbInsertWebhookEndpoint } from '@/db/functions/webhook';

import { webhookEndpointSchema, type WebhookEndpointFormData } from './schemas';

export async function createWebhookEndpointAction(input: WebhookEndpointFormData) {
  const user = await getUser();

  const hasPermission = await checkPermissions({
    permissionSets: [
      {
        resource: 'webHooks',
        permissions: ['create'],
      },
    ],
  });

  if (!hasPermission) {
    throw new Error('You do not have permission to create a job in this organization');
  }

  const parsed = webhookEndpointSchema.safeParse(input);

  if (!parsed.success) {
    throw new Error(parsed.error.issues[0]?.message ?? 'Invalid webhook endpoint');
  }

  const data = parsed.data;
  const project = await dbGetProjectById({
    projectId: data.projectId,
    organizationId: user.organizationId,
  });

  if (project === undefined) {
    throw new Error('Project not found');
  }

  const endpoint = await dbInsertWebhookEndpoint({
    ...data,
    userId: user.id,
    organizationId: user.organizationId,
  });

  if (endpoint === undefined) {
    throw new Error('Failed to create webhook endpoint');
  }

  return endpoint;
}
