import multer from 'multer';
import { v4 as uuidv4 } from 'uuid';
import path from 'path';
import fs from 'fs';

function sanitizeSegment(value, fallback) {
    if (value === undefined || value === null) return fallback;
    const cleaned = String(value).trim().replace(/[^a-zA-Z0-9_-]/g, '');
    return cleaned || fallback;
}

const USER_FOLDER_ALIASES = new Set([
    'user',
    'users',
    'avatar',
    'avatars',
    'profile',
    'profile_picture',
]);

const storage = multer.diskStorage({
    destination: (req, file, cb) => {
        const rawClientId =
            req.uploadClientId ??
            req.authContext?.company_id ??
            req.gym?.clientId ??
            req.gym?.id ??
            req.user?.companyId ??
            req.user?.clientId ??
            req.query?.clientId ??
            req.body?.clientId ??
            req.headers['x-client-id'] ??
            req.user?.id;
        const clientId = sanitizeSegment(rawClientId, 'common');

        const rawFolder =
            req.uploadFolder ??
            req.query?.folder ??
            req.query?.category ??
            req.query?.type ??
            req.body?.folder ??
            req.body?.category ??
            req.headers['x-upload-folder'];
        const cleanedFolder = sanitizeSegment(rawFolder, 'general').toLowerCase();
        const subFolder = USER_FOLDER_ALIASES.has(cleanedFolder) ? 'user' : cleanedFolder;
        req.resolvedUploadSubFolder = subFolder;

        const uploadDir = path.join(process.cwd(), 'uploads', `storage_${clientId}`, subFolder);
        if (!fs.existsSync(uploadDir)) {
            fs.mkdirSync(uploadDir, { recursive: true });
        }
        cb(null, uploadDir);
    },
    filename: (req, file, cb) => {
        const ext = path.extname(file.originalname || '').toLowerCase() || '.jpg';
        const prefix =
            req.resolvedUploadSubFolder === 'user' && req.user?.id
                ? `user_${sanitizeSegment(req.user.id, 'member')}_`
                : '';
        const uniqueName = `${prefix}${uuidv4()}${ext}`;
        cb(null, uniqueName);
    }
});

export const upload = multer({
    storage,
    limits: {
        fileSize: 10 * 1024 * 1024 // 10MB limit
    },
    fileFilter: (req, file, cb) => {
        const allowedMimeTypes = [
            'image/jpeg',
            'image/png',
            'image/webp',
            'video/mp4',
            'video/quicktime',
            'video/x-msvideo',
            'application/pdf'
        ];
        if (allowedMimeTypes.includes(file.mimetype)) {
            cb(null, true);
        } else {
            cb(new Error('Invalid file type'), false);
        }
    }
});
