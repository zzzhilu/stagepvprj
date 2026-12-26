import { requireAdmin } from '@/lib/admin-auth-server';
import { driveRedirect } from '@/lib/drive-redirect';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
    const unauthorized = requireAdmin(request);
    if (unauthorized) return unauthorized;
    return driveRedirect(new URL(request.url).searchParams.get('fileId'));
}
