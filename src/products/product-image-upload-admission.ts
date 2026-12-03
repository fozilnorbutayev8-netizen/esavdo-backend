import { HttpException, HttpStatus, Injectable } from '@nestjs/common';

const MAX_CONCURRENT_UPLOADS = 3;

/** Process-local, no-queue admission control for Product Images request bodies. */
@Injectable()
export class ProductImageUploadAdmission {
  private activeUploads = 0;

  acquire(): () => void {
    if (this.activeUploads >= MAX_CONCURRENT_UPLOADS) {
      throw new HttpException('Bir vaqtda ko‘pi bilan 3 ta rasm yuklash mumkin', HttpStatus.TOO_MANY_REQUESTS);
    }

    this.activeUploads += 1;
    let released = false;

    return () => {
      if (released) return;
      released = true;
      this.activeUploads -= 1;
    };
  }
}
