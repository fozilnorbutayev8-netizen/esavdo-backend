// This is a fixed, non-secret bcrypt sentinel used to equalize login work
// when the requested account or its password hash does not exist.
export const DUMMY_BCRYPT_HASH =
  '$2b$12$UTtW5kwrDMtP8CLFaH6YresPtuO15TejTuWbF5Q1zgMZboC0qoTf2';
