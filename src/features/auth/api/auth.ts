const BASE_URL = import.meta.env.VITE_BASE_SERVER_URL;
import { apiRequest } from "../../../lib/apiClient";

const waitForBackend = async () => {
    for (let attempt = 0; attempt < 3; attempt += 1) {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 10_000);
        try {
            await apiRequest('health', {
                signal: controller.signal,
                cache: 'no-store',
            }, false);
            return;
        }
        catch {
            if (attempt === 2) {
                throw new Error('Unable to connect to the server. Please try again.');
            }
        }
        finally {
            clearTimeout(timeout);
        }
        await new Promise(resolve => setTimeout(resolve, 1_000));
    }
};

const OAuthLoginAPI = async (provider: string) => {
    window.location.href = `${BASE_URL}/api/auth/${provider}`;
}

const Logout = async () => {
    return apiRequest(`api/auth/logout`, {
        method: 'POST',
    });
}

export {
    waitForBackend,
    OAuthLoginAPI,
    Logout
};
