'use server';

import { auth } from '@/auth';
import { checkPermissions, getUser } from '@/auth/utils';
import { dbInsertJob } from '@/db/functions/job';
import { dbGetProjectById } from '@/db/functions/project';
import { headers } from 'next/headers';

import { jobFormSchema, type JobFormData } from '../../projects/[projectId]/schemas';

export async function createJobInOrganizationAction({
  job,
  projectId,
}: {
  job: JobFormData;
  projectId: string;
}) {
  try {
    const user = await getUser();

    const activeOrganization = await auth.api.getFullOrganization({
      headers: await headers(),
    });

    if (activeOrganization === null) {
      throw new Error('No active organization found');
    }

    const hasPermission = await checkPermissions({
      permissionSets: [
        {
          resource: 'job',
          permissions: ['create'],
        },
      ],
    });

    if (!hasPermission) {
      throw new Error('You do not have permission to create a job in this organization');
    }

    const parsed = jobFormSchema.safeParse(job);

    if (!parsed.success) {
      throw new Error(parsed.error.issues[0]?.message ?? 'Invalid job data');
    }

    const project = await dbGetProjectById({
      projectId,
      organizationId: activeOrganization.id,
    });

    if (project === undefined) {
      throw new Error('Project not found');
    }

    const newJob = await dbInsertJob({
      ...parsed.data,
      projectId: project.id,
      userId: user.id,
      organizationId: activeOrganization.id,
      nextRunAt: new Date(),
    });

    if (newJob === undefined) {
      throw new Error('Failed to create job');
    }

    return newJob;
  } catch (error) {
    console.error('Error creating job:', error);
    throw error;
  }
}
