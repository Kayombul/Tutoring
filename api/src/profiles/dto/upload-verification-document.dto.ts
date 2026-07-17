import { IsIn } from 'class-validator';
import { doc_type } from '../../generated/prisma/client';

/** Which document slot this upload fills. Multipart text field alongside the `file` part. */
export class UploadVerificationDocumentDto {
  @IsIn([doc_type.result_slip, doc_type.live_photo])
  type!: doc_type;
}
