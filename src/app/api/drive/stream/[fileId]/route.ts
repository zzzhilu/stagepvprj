import { driveOptions, driveRedirect } from '@/lib/drive-redirect';

export const OPTIONS = driveOptions;

export async function GET(_request: Request, context: { params: Promise<{ fileId: string }> }) {
    return driveRedirect((await context.params).fileId);
}
