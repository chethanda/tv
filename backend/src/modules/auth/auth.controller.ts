import { NextFunction, Request, Response } from 'express';
import { sendSuccess } from '../../utils/apiResponse';
import * as authService from './auth.service';

export async function login(req: Request, res: Response, next: NextFunction) {
  try {
    const result = await authService.loginUser(req.body.phone, req.body.password);
    return sendSuccess(res, result, 'Logged in successfully');
  } catch (err) {
    next(err);
  }
}

export async function refresh(req: Request, res: Response, next: NextFunction) {
  try {
    const result = await authService.refreshAuthTokens(req.body.refreshToken);
    return sendSuccess(res, result, 'Token refreshed');
  } catch (err) {
    next(err);
  }
}

export async function logout(req: Request, res: Response, next: NextFunction) {
  try {
    await authService.logoutUser(req.user!.id);
    return sendSuccess(res, null, 'Logged out successfully');
  } catch (err) {
    next(err);
  }
}

export async function me(req: Request, res: Response, next: NextFunction) {
  try {
    const profile = await authService.getUserProfile(req.user!.id);
    return sendSuccess(res, profile);
  } catch (err) {
    next(err);
  }
}

export async function changePassword(req: Request, res: Response, next: NextFunction) {
  try {
    await authService.changePassword(
      req.user!.id,
      req.body.currentPassword,
      req.body.newPassword,
    );
    return sendSuccess(res, null, 'Password updated successfully');
  } catch (err) {
    next(err);
  }
}

export async function updateUpiSettings(req: Request, res: Response, next: NextFunction) {
  try {
    const profile = await authService.updateUpiSettings(req.user!, req.body, req.file);
    return sendSuccess(res, profile, 'UPI payment details updated successfully');
  } catch (err) {
    next(err);
  }
}

export async function getUpiQr(req: Request, res: Response, next: NextFunction) {
  try {
    const wantsSignedUrl = req.query.format === 'signed-url';
    const result = await authService.getUpiQrFile(req.user!, String(req.params.userId), {
      signedUrl: wantsSignedUrl,
    });
    if (result.kind === 'signed-url') {
      return sendSuccess(res, { signedUrl: result.signedUrl });
    }
    res.setHeader('Content-Type', result.contentType);
    res.setHeader('Cache-Control', 'private, max-age=0, no-store');
    result.stream.on('error', next);
    return result.stream.pipe(res);
  } catch (err) {
    next(err);
  }
}
